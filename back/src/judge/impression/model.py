"""印象の分類モデル（ONNX）で、書かれた「と」の画像から印象 4 種の確率を出す。

モデルは ml/tools/train.py fit が書き出したもの。次の 2 つを、同じ名前で置く。
  back/src/resources/models/impression.onnx   モデル
  back/src/resources/models/impression.json   クラス・前処理の版・「とても強い印象」の境目など（fit が書く model.json）
置き場所は環境変数 IMPRESSION_MODEL（.onnx のパス）で変えられる（settings.py）。

- 入力: どんな画像でもよい（preprocess.normalize で学習と同じ形にする）。
- 本番のサーバーは vCPU 1/4 なので、計算に使うスレッドは 1 つ。モデルは最初の 1 回だけ読み込む。
- モデルが無い・読めないときは None を返す（判定は止めず、アルゴリズムの印象に切り替える。engine.py）。

「とても強い印象」（strong）: いちばん高い確率が、その印象の境目以上のとき。
- 本番（predict）: 境目は判定のたびに、本番の確率から自動で更新する（adaptive.py）。判定が少ないうちは、
  impression.json の strong_thresholds（リリース前に val ＋ test で決めた値）を使う。
- ImpressionModel.predict だけを呼ぶとき（学習側の確認など）: impression.json の値のまま。
  無ければ settings.strong_impression_default。
"""

from __future__ import annotations

import json
import logging
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

from ..settings import settings
from .preprocess import PREPROCESS_VERSION, normalize

log = logging.getLogger(__name__)


@dataclass
class ImpressionPrediction:
    label: str                         # いちばん確率の高い印象（kawaii など）
    probs: dict[str, float]            # 印象ごとの確率（合計 1）
    strong: bool                       # とても強い印象か
    threshold: float                   # strong の境目
    model: str                         # モデルの名前（記録用）
    ms: int = 0                        # 前処理と推論にかかった時間
    extra: dict = field(default_factory=dict)


def softmax(logits: np.ndarray, temperature: float = 1.0) -> np.ndarray:
    z = logits / temperature
    z = z - z.max(-1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(-1, keepdims=True)


class ImpressionModel:
    def __init__(self, onnx_path: Path) -> None:
        import onnxruntime as ort

        self.path = Path(onnx_path)
        self.meta = json.loads(self.path.with_suffix(".json").read_text(encoding="utf-8"))
        if self.meta.get("preprocess") != PREPROCESS_VERSION:
            raise ValueError(f"前処理の版が違います（モデル {self.meta.get('preprocess')}、いま {PREPROCESS_VERSION}）")
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(self.path), options, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.classes: list[str] = list(self.meta["classes"])
        self.thresholds: dict[str, float] = self.meta.get("strong_thresholds") or {}
        self.name = f"{self.meta.get('backbone', '?')}@{self.meta.get('created_at', '?')}"

    def predict(self, image: Image.Image) -> ImpressionPrediction:
        t0 = time.perf_counter()
        x = np.asarray(normalize(image), dtype=np.float32)[None, None] / 255.0
        logits = self.session.run(None, {self.input_name: x})[0]
        p = softmax(logits, float(self.meta.get("temperature", 1.0)))[0]
        best = int(p.argmax())
        label = self.classes[best]
        threshold = float(self.thresholds.get(label, settings.strong_impression_default))
        return ImpressionPrediction(
            label=label,
            probs={c: round(float(v), 4) for c, v in zip(self.classes, p)},
            strong=bool(p[best] >= threshold),
            threshold=threshold,
            model=self.name,
            ms=int((time.perf_counter() - t0) * 1000),
        )


_lock = threading.Lock()
_model: ImpressionModel | None = None
_failed_path: Path | None = None


def get_model() -> ImpressionModel | None:
    """読み込んだモデル。無い・読めないときは None（失敗は 1 回だけ記録する）。"""
    global _model, _failed_path
    path = settings.impression_model_path
    if _model is not None and _model.path == path:
        return _model
    if _failed_path == path:
        return None
    with _lock:
        if _model is not None and _model.path == path:
            return _model
        try:
            if not path.is_file():
                raise FileNotFoundError(path)
            _model = ImpressionModel(path)
            log.info("印象のモデルを読み込みました: %s（%s）", path, _model.name)
            return _model
        except Exception:  # noqa: BLE001 - モデルが無くても判定は続ける
            log.exception("印象のモデルを読み込めませんでした（%s）。アルゴリズムの印象を使います", path)
            _failed_path = path
            return None


def predict(image: Image.Image | None) -> ImpressionPrediction | None:
    """画像の印象。画像・モデルが無い、推論に失敗したときは None。"""
    if image is None:
        return None
    model = get_model()
    if model is None:
        return None
    try:
        prediction = model.predict(image)
    except Exception:  # noqa: BLE001
        log.exception("印象の推論に失敗しました")
        return None
    if settings.strong_auto:
        from . import adaptive

        top = prediction.probs[prediction.label]
        strong, threshold, info = adaptive.ADAPTIVE.judge(model.name, prediction.label, top, prediction.threshold)
        prediction.strong, prediction.threshold = bool(strong), threshold
        prediction.extra.update(info)
    return prediction


def reset() -> None:
    """読み込んだモデルを捨てる（テスト・モデルの差し替え用）。"""
    global _model, _failed_path
    with _lock:
        _model, _failed_path = None, None
