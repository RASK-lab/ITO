"""解析エンジンと、くつしたの決め方。

- analyze(): 線のデータを解析する（誤タップの除外、「と」か、お手本との照合、特徴量、印象の軸）
- decide():  綺麗さ（アルゴリズムだけ）と印象（分類モデル）から、くつしたの ID を決める
- template_comment(): AI が使えないときのメッセージ

  綺麗さ: お手本との照合の点数（geometry）を、みんなの平均とばらつきでそろえた品質点 → 5 段階
  印象:   画像から分類モデルで 4 種（impression/model.py）。モデルが無いときは、アルゴリズムの軸で 4 種から
  特別な書き方（analysis/rare.py）: アルゴリズムの条件と、「とても強い印象」（モデルの確率がとても高い）

AI（Claude）はメッセージを書くだけ（service.py）。判定には使わない。
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

from . import catalog, comments, render
from .analysis import axes, features as feat, population, rare
from .analysis.strokes import InputStrokes, prepare_input
from .geometry.score import evaluate
from .impression.model import ImpressionPrediction
from .refs import DISTRACTORS, TARGET
from .schemas import GeometryResult

# 品質点は「みんなの平均 = 50、標準偏差 = 15」になるよう正規化する。
# 境界は正規分布でおよそ 10% / 20% / 40% / 20% / 10% に分かれる位置
QUALITY_BOUNDS = (31, 42, 58, 69)   # Q1 < 31 <= Q2 < 42 <= Q3 < 58 <= Q4 < 69 <= Q5
# 「と」と読めない（not_to。レアの「片方だけの靴下」）とみなすのは、はっきり「と」でないときだけ:
#   お手本の「と」との一致がとても低い、または、形の近い字（ト・こ・し・て）のほうが大きな差で近い。
# 手書きの「と」でも「し」などが数点上回ることはよくあるので、少しの差では「と」でないとはしない
# （2026-11-29、開発者用の確認ページの 28 件で 29% が not_to になり、出すぎたため。35 点・差 0 から変えた）
IS_TO_MIN_GEOMETRY = 25
NOT_TO_MARGIN = 20


def quality_rank(score: float) -> int:
    return 1 + sum(score >= b for b in QUALITY_BOUNDS)


def quality_score(geometry_total: float) -> float:
    """お手本との照合の点数を、みんなの平均・ばらつきで正規化した品質点（平均 50）。"""
    z = population.zscore("geometry", geometry_total)
    return float(min(100.0, max(0.0, 50 + 15 * z)))


@dataclass
class Analysis:
    inp: InputStrokes
    geometry: GeometryResult
    distractor_totals: dict[str, int]
    is_to_geometry: bool
    order_reversed: bool
    features: dict[str, float | None]
    axes: axes.AxisResult
    timings: dict[str, int] = field(default_factory=dict)

    def feature_descriptions(self) -> list[str]:
        return [population.describe(k, v, self.axes.zs.get(k, 0.0)) for k, v in self.features.items() if k in population.DEFAULTS]


def analyze(points_list, pointer_types, canvas) -> Analysis:
    t0 = time.perf_counter()
    inp = prepare_input(points_list, pointer_types, canvas)
    strokes = [a[:, :3] for a in inp.kept]
    geo = evaluate(TARGET, strokes, inp.pointer_types)
    others = {c: evaluate(c, strokes, inp.pointer_types).total for c in DISTRACTORS}
    is_to = geo.total >= IS_TO_MIN_GEOMETRY and max(others.values()) - geo.total < NOT_TO_MARGIN
    matched = {p.stroke: p.matched_user_stroke for p in geo.per_stroke}
    order_reversed = (
        len(inp.kept) == 2 and matched.get(1) == 2 and matched.get(2) == 1
    )
    f = feat.compute(inp, [p.ending.detected for p in geo.per_stroke if p.matched_user_stroke])
    ax = axes.compute(f, inp.pointer_types)
    return Analysis(
        inp=inp, geometry=geo, distractor_totals=others, is_to_geometry=is_to,
        order_reversed=order_reversed, features=f, axes=ax,
        timings={"analysis": int((time.perf_counter() - t0) * 1000)},
    )


def algorithm_impression(a: Analysis) -> str:
    """分類モデルが使えないときの印象。アルゴリズムの軸から、モデルと同じ 4 種のどれかを選ぶ。"""
    for imp in a.axes.candidates:
        if imp in catalog.MODEL_IMPRESSIONS:
            return imp

    def score(imp: str) -> float:
        for axis, (pos, neg, _) in axes.AXES.items():
            if imp in (pos, neg):
                return a.axes.scores[axis] * (1 if imp == pos else -1)
        return float("-inf")

    return max(catalog.MODEL_IMPRESSIONS, key=score)


def decide(a: Analysis, prediction: ImpressionPrediction | None) -> dict:
    """解析の結果（綺麗さ・特別な書き方）と、分類モデルの印象から、くつしたを決める。"""
    impression = prediction.label if prediction else algorithm_impression(a)
    q = quality_score(a.geometry.total)
    rank = quality_rank(q)
    special, checks = rare.judge(
        is_to=a.is_to_geometry, n_strokes=len(a.inp.kept), order_reversed=a.order_reversed,
        features=a.features, axis_scores=a.axes.scores, quality=q,
        strong_impression=bool(prediction and prediction.strong),
    )
    # レアのくつしたが台帳にあればレアを優先、無ければ「印象 × 綺麗さ」のくつした
    rare_id = catalog.rare_sock_id(special, impression)
    return {
        "sock_id": rare_id or catalog.sock_id(rank, impression),
        "rare": rare_id is not None, "special": special, "special_checks": checks,
        "impression": impression,
        "impression_source": "model" if prediction else "algorithm",
        "impression_probs": prediction.probs if prediction else None,
        "impression_strong": bool(prediction and prediction.strong),
        "impression_threshold": prediction.threshold if prediction else None,
        "impression_threshold_info": prediction.extra if prediction else None,
        "impression_model": prediction.model if prediction else None,
        "quality_score": round(q, 1), "quality_rank": rank, "is_to": a.is_to_geometry,
    }


def plain_png(a: Analysis) -> bytes:
    return render.render_plain([s[:, :2] for s in a.inp.kept])


def template_comment(decision: dict) -> str:
    return comments.template_comment(decision["sock_id"], decision["impression"], decision["special"])


def debug_info(a: Analysis, decision: dict, extra: dict | None = None) -> dict:
    return {
        "sock": {k: catalog.item(decision["sock_id"])[k] for k in ("name", "rarity", "comment")},
        "quality": {"rank": decision["quality_rank"], "score": decision["quality_score"], "geometry": a.geometry.total},
        "impression": {
            "id": decision["impression"], "source": decision["impression_source"],
            "probs": decision["impression_probs"], "strong": decision["impression_strong"],
            "threshold": decision["impression_threshold"], "model": decision["impression_model"],
            **(decision.get("impression_threshold_info") or {}),
            "algorithm_candidates": a.axes.candidates,
            "axes": {k: round(v, 2) for k, v in a.axes.scores.items()},
        },
        "is_to": {"final": decision["is_to"], "geometry": a.is_to_geometry, "geometry_total": a.geometry.total,
                  "distractors": a.distractor_totals},
        "special": decision["special"],
        "special_checks": decision["special_checks"],
        "features": {k: (None if v is None else round(float(v), 4)) for k, v in a.features.items()},
        "feature_text": a.feature_descriptions(),
        "geometry_items": a.geometry.items.model_dump(),
        "ignored_strokes": [i + 1 for i in a.inp.ignored],
        **(extra or {}),
    }


def strokes_for_render(a: Analysis) -> list[np.ndarray]:
    return [s[:, :2] for s in a.inp.kept]
