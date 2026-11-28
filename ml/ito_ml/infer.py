"""学習したモデル（ONNX）で推論する。中身は本番と同じもの（back/src/judge/impression/model.py）を使う。

要るもの: onnxruntime、numpy、pillow

    from ito_ml.infer import ImpressionModel
    model = ImpressionModel("ml/runs/<日時>/model.onnx")   # 隣の model.json も読む
    model.predict(Image.open("drawing.png"))
    # → {"label": "kawaii", "probs": {"kawaii": 0.61, ...}, "strong": False, "preprocess": "v1"}

- 入力の画像は何でもよい（色付き・透明・暗い地でも）。preprocess.normalize で学習と同じ形にする。
- 本番のサーバーは vCPU 1/4 なので、計算に使うスレッドは 1 つ。
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image

from .preprocess import PREPROCESS_VERSION  # back/ を読み込めるようにする（preprocess.py）
from src.judge.impression.model import ImpressionModel as _BackModel  # noqa: E402
from src.judge.impression.model import softmax  # noqa: E402,F401


class ImpressionModel:
    def __init__(self, onnx_path: str | Path) -> None:
        self._model = _BackModel(Path(onnx_path))
        self.meta = self._model.meta
        self.classes = self._model.classes
        self.session = self._model.session

    def predict(self, image: Image.Image) -> dict:
        p = self._model.predict(image)
        return {"label": p.label, "probs": p.probs, "strong": p.strong, "preprocess": PREPROCESS_VERSION}
