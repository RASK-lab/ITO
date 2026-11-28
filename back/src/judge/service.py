"""分析の入口。ほかのモジュールからは、ここの関数だけを呼べばよい。

    from src.judge.service import judge_sync

    result = judge_sync(strokes=[{"pointerType": "mouse", "points": [[x, y, t, p], ...]}, ...],
                        canvas=(1024, 1024), image=白黒の画像)
    result.sock_id   # くつしたの ID（例: "REGAL-01"）。back/src/resources/socks.json の id
    result.comment   # 利用者に見せるメッセージ（2〜3 文）
    result.degraded  # AI を使えず、テンプレートの文で返したとき True
    result.record()  # 記録用の判定結果（綺麗さ・印象の確率・特別な書き方など。利用者には見せない）

流れ（くわしくは back/src/judge/README.md）:

1. 解析エンジン（AI なし、0.3 秒ほど）: 誤タップの除外、「と」か、お手本との照合（→ 綺麗さ 5 段階）、
   特徴量、特別な書き方
2. 印象の分類モデル（AI なし、0.1 秒ほど）: 画像から印象 4 種の確率。とても強ければ特別な書き方の 1 つ
3. くつしたを決める: 特別な書き方のレア、無ければ 綺麗さ × 印象 のマス
4. AI（Claude）: 書いた「と」とくつしたを見て、利用者に語りかけるメッセージを書く

AI はどこで失敗しても（キーが無い、通信の失敗、時間切れ、1 日の上限）、例外は出さずに
テンプレートの文に切り替える。くつしたは AI に関係なく決まる。AI に使う時間の合計は
JUDGE_AI_BUDGET_S 秒まで（settings.py）。
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable

import anyio.from_thread
from PIL import Image

from . import catalog, engine
from .analysis import rare
from .analysis.axes import IMPRESSION_LABELS
from .impression import model as impression_model
from .llm import client as llm
from .llm.prompts import comment_user_text, forbidden_words_in, mentions_impression
from .settings import settings

log = logging.getLogger(__name__)

# DEV=1 のとき、判定したデータを置く場所（Git には入らない）
EVAL_DIR = Path(__file__).resolve().parents[1] / "eval_data"
# 記録の形の版（形を変えたら上げる）
RECORD_VERSION = 1


@dataclass
class JudgeResult:
    sock_id: str                 # くつしたの ID（台帳の id）
    comment: str                 # 利用者に見せるメッセージ
    degraded: bool               # AI を使えなかったとき True
    debug: dict[str, Any] = field(default_factory=dict)  # 内部の評価（綺麗さ・印象・特徴量など。利用者には見せない）

    def record(self) -> dict[str, Any]:
        """記録に残す判定結果（JSON にできる形）。"""
        return {"version": RECORD_VERSION, "sock_id": self.sock_id, "comment": self.comment,
                "degraded": self.degraded, **self.debug}


def _strokes_args(strokes: Iterable[Any]) -> tuple[list, list[str]]:
    """線のデータを、dict（JSON のまま）でも pydantic のモデルでも受け取れるようにする。"""
    points, types = [], []
    for s in strokes:
        if isinstance(s, dict):
            points.append(s["points"])
            types.append(s.get("pointerType", "mouse"))
        else:
            points.append(s.points)
            types.append(getattr(s, "pointerType", "mouse"))
    return [[list(p) for p in pts] for pts in points], types


def _analyze(strokes: Iterable[Any], canvas: tuple[float, float], image: Image.Image | None):
    """解析エンジンと印象の分類モデル。画像が無いとき（/api/judge/*）は、線から描いた画像を使う。"""
    points, types = _strokes_args(strokes)
    a = engine.analyze(points, types, canvas)
    timings = dict(a.timings)
    if image is None:
        image = Image.open(io.BytesIO(engine.plain_png(a)))
    prediction = impression_model.predict(image)
    if prediction is not None:
        timings["impression"] = prediction.ms
    d = engine.decide(a, prediction)
    return a, d, timings


def judge_without_ai(strokes: Iterable[Any], canvas: tuple[float, float],
                     image: Image.Image | None = None) -> JudgeResult:
    """AI を使わずに判定する（メッセージはテンプレートの文。速く、無料）。"""
    a, d, timings = _analyze(strokes, canvas, image)
    return JudgeResult(
        sock_id=d["sock_id"], comment=engine.template_comment(d), degraded=True,
        debug=engine.debug_info(a, d, {"timings_ms": timings}),
    )


async def _comment(a: engine.Analysis, d: dict, png: bytes, timings: dict) -> tuple[str | None, dict]:
    """AI にメッセージを書いてもらう。返り値: (メッセージ or None, debug の追加分)"""
    extra: dict[str, Any] = {}
    sid = d["sock_id"]
    sock_image = catalog.image_source(sid)
    extra["sock_image_used"] = str(sock_image) if sock_image else None
    # 印象がくつしたを決めたか（通常のマス、とても強い印象のレア）。アルゴリズムだけで決まるレア
    # （一筆書き・書き順が逆など）は印象を見ていないので、AI にも印象を渡さず、触れなくてよい
    impression_used = d["special"] in (None, "strong_impression")
    extra["impression_required"] = impression_used
    special_note = None
    if d["special"] == "strong_impression":
        special_note = f"「{IMPRESSION_LABELS[d['impression']]}」の性格がとびきり強く表れた"
    elif d["special"]:
        special_note = rare.NOTES.get(d["special"])
    user_text = comment_user_text(
        sock_label=catalog.label(sid),
        impression_label=IMPRESSION_LABELS[d["impression"]] if impression_used else None,
        quality_rank=d["quality_rank"],
        special_note=special_note,
        judge_reason=None,
        feature_text=a.axes.reasons.get(d["impression"], []) if impression_used else [],
        description=catalog.description(sid),
        has_image=sock_image is not None,
    )
    label = IMPRESSION_LABELS[d["impression"]]

    def problems(text: str) -> list[str]:
        """書き直してほしい点（無ければ空）"""
        out = []
        if bad := forbidden_words_in(text):
            out.append(f"使わない言葉（{'、'.join(bad)}）が入っていました。その言葉を使わずに書いてください。")
        if impression_used and not mentions_impression(text, d["impression"]):
            out.append(f"この「と」の性格「{label}」に触れていませんでした。「{label}」という言葉（または、その言い換え）を必ず使い、"
                       "その性格が靴下に表れたことを書いてください。")
        return out

    t = time.perf_counter()
    c = await llm.comment(png, sock_image, user_text)
    # 仕組みの言葉が入っている、印象に触れていない、のどちらかなら 1 回だけ書き直させる。
    # それでも直らなければテンプレートの文（印象の言葉が必ず入る）
    if c is not None and (issues := problems(c.comment)):
        extra["comment_retried"] = True
        extra["comment_retry_reasons"] = issues
        c = await llm.comment(png, sock_image, user_text + "\n前回の文章について: " + " ".join(issues)
                              + " 編み上がった靴下を手渡す言葉として書き直してください。")
        if c is not None and problems(c.comment):
            c = None
    timings["ai_comment"] = int((time.perf_counter() - t) * 1000)
    comment = c.comment.strip() if c is not None and c.comment.strip() else None
    return comment, extra


async def judge(strokes: Iterable[Any], canvas: tuple[float, float],
                image: Image.Image | None = None) -> JudgeResult:
    """書いた「と」を判定し、くつしたとメッセージを返す（AI を使う。数秒かかる）。

    strokes: 線の配列。各要素は {"pointerType": "mouse"|"touch"|"pen", "points": [[x, y, t, pressure], ...]}
             （dict でも、同じ項目を持つ pydantic のモデルでもよい）
    canvas:  座標の基準にした枠の (幅, 高さ)。例: (1024, 1024)
    image:   書いた「と」の画像（/api/drawings が受け取った画像）。印象の分類に使う。
             無ければ線から描いた画像を使う。
    """
    a, d, timings = _analyze(strokes, canvas, image)
    try:
        comment, extra = await asyncio.wait_for(
            _comment(a, d, engine.plain_png(a), timings), timeout=settings.judge_ai_budget_s)
    except asyncio.TimeoutError:
        log.warning("AI が %.0f 秒以内に終わらなかったので、テンプレートの文にします", settings.judge_ai_budget_s)
        comment, extra = None, {"ai_timeout": True}
    except Exception:  # noqa: BLE001 - メッセージの失敗で確定を止めない
        log.exception("AI の処理で予期しない失敗。テンプレートの文にします")
        comment, extra = None, {"ai_error": True}

    return JudgeResult(
        sock_id=d["sock_id"],
        comment=comment or engine.template_comment(d),
        degraded=comment is None,
        debug=engine.debug_info(a, d, {**extra, "timings_ms": timings}),
    )


def judge_sync(strokes: Iterable[Any], canvas: tuple[float, float],
               image: Image.Image | None = None) -> JudgeResult:
    """judge() を、async でない関数から呼ぶための入口。

    FastAPI の `def`（async でない）経路は、AnyIO の作業スレッドで動く。そこからは
    anyio.from_thread.run でサーバーのイベントループに処理を頼む（ループを止めずに済む）。
    それ以外（スクリプトやテストから直接呼んだとき）は、その場でループを作って動かす。
    """
    try:
        return anyio.from_thread.run(judge, strokes, canvas, image)
    except RuntimeError:
        # 作業スレッドの外から呼ばれた
        return asyncio.run(judge(strokes, canvas, image))


def save_for_tuning(request: dict, result: JudgeResult, *, source: str) -> None:
    """DEV=1 のとき、判定したデータを back/src/eval_data/requests/ に保存する（調整・不具合調査用）。

    保存したデータは `python -m src.judge.tools.diagnose`（偏りの集計）と
    `python -m src.judge.tools.build_population`（平均の作り直し）が読む。
    """
    if not settings.dev:
        return
    try:
        d = EVAL_DIR / "requests"
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{datetime.now():%Y%m%d-%H%M%S-%f}.json").write_text(json.dumps({
            "source": source, "request": request, "sock_id": result.sock_id, "comment": result.comment,
            "degraded": result.degraded, "analysis": result.debug,
        }, ensure_ascii=False, default=str), encoding="utf-8")
    except Exception:  # noqa: BLE001 - 記録の失敗で確定を止めない
        log.exception("判定データを保存できませんでした")
