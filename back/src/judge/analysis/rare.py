"""特別な書き方の検出（上から優先）。当てはまると、台帳の「幻」のくつした（RARE-*）が出る。

- アルゴリズムで見るもの（線のデータ・お手本との照合）: not_to 〜 very_large、balanced
- 印象の分類モデルで見るもの: strong_impression（その印象の確率が、とても高い）。
  くつしたは印象ごとに決めてある（catalog.STRONG_IMPRESSION_SOCKS）。
しきい値は、台帳のくつしたの説明（data/socks/socks.json の review.reason）に合わせてある。
"""

from __future__ import annotations

THRESHOLDS = {
    "many_taps_min": 3,
    "masterpiece_min_quality": 95,
    "very_fast_max_duration": 0.5,   # 秒（RARE-06「0.5秒未満で書き終えた」）
    "very_slow_min_duration": 60.0,  # 秒（RARE-07「60秒以上かけて」）
    "very_small_max_size": 0.05,     # キャンバス長辺に対する比（RARE-08「キャンバスの5%にも満たない」）
    "very_large_min_size": 0.95,
    "balanced_max_axis": 0.35,       # 全軸の |スコア| がこれ未満
}

# 優先の順（上から）。strong_impression はアルゴリズムの特別な書き方のあと、balanced の前
ORDER = ("not_to", "one_stroke", "reversed_order", "many_taps", "masterpiece", "very_fast", "very_slow",
         "very_small", "very_large", "strong_impression", "balanced")

NOTES = {
    "not_to": "「と」とは少し違う字に見えた",
    "one_stroke": "一筆で書いた",
    "reversed_order": "2画目から書き始めた（書き順が逆）",
    "many_taps": "小さな点や継ぎ足しが多い",
    "masterpiece": "お手本のように見事な字",
    "very_fast": "目にも止まらぬ速さで書いた",
    "very_slow": "とても時間をかけて書いた",
    "very_small": "とても小さく書いた",
    "very_large": "キャンバスいっぱいに大きく書いた",
    "strong_impression": "その性格がとびきり強く表れた",
    "balanced": "どの印象にも偏らない、ど真ん中の書きぶり",
}


def judge(
    *,
    is_to: bool,
    n_strokes: int,
    order_reversed: bool,
    features: dict[str, float | None],
    axis_scores: dict[str, float],
    quality: float | None,
    strong_impression: bool = False,
) -> tuple[str | None, dict[str, bool]]:
    """返り値: (最も優先度の高い特別な書き方のキー または None, 各条件の判定結果)"""
    T = THRESHOLDS
    dur = features.get("duration")
    size = features.get("size") or 0.0
    checks = {
        "not_to": not is_to,
        "one_stroke": n_strokes == 1,
        "reversed_order": order_reversed,
        "many_taps": (features.get("sloppiness") or 0) >= T["many_taps_min"],
        "masterpiece": quality is not None and quality >= T["masterpiece_min_quality"],
        "very_fast": dur is not None and dur < T["very_fast_max_duration"],
        "very_slow": dur is not None and dur >= T["very_slow_min_duration"],
        "very_small": size < T["very_small_max_size"],
        "very_large": size >= T["very_large_min_size"],
        "strong_impression": strong_impression,
        "balanced": all(abs(s) < T["balanced_max_axis"] for s in axis_scores.values()),
    }
    checks = {k: bool(checks[k]) for k in ORDER}
    for key in ORDER:
        if checks[key]:
            return key, checks
    return None, checks
