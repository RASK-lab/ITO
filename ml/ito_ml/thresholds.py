"""「とても強い印象」の境目（レアのくつしたを出すかどうかの閾値）を決める計算。

境目には正解のラベルが無い。「どのくらいの頻度でレアを出すか」を決める設定値なので、
次の決め方をする: 印象ごとに、その印象と答えた画像の「いちばん高い確率」を並べ、
上位 (1 - quantile) に入る値を境目にする（quantile 0.97 なら、その印象の 3% がレアになる）。

使う確率（どちらも、学習に使っていない画像）:
- リリース前: 学習データの val ＋ test（ml/tools/train.py calibrate、fit の最後）
- リリース後: 本番の判定の記録（R2 の judgments/<id>.json の impression.probs。
  ml/tools/recalibrate_from_judgments.py）。本番の入力（アプリの手書き）そのものなので、こちらが本命。
  記録がたまるたびに決め直す。
"""

from __future__ import annotations

from datetime import datetime

import numpy as np

QUANTILE = 0.97
# その印象と答えた画像がこれより少なければ、境目を決めない（前の境目・既定値のまま）
MIN_COUNT = 20


def strong_thresholds(probs: np.ndarray, classes: list[str], quantile: float = QUANTILE,
                      min_count: int = MIN_COUNT) -> tuple[dict[str, float], dict]:
    """probs: N×クラス数 の確率。返り値: ({印象: 境目}, 集計)"""
    probs = np.asarray(probs, dtype=np.float64)
    pred, top = probs.argmax(1), probs.max(1)
    thresholds, counts = {}, {}
    for k, c in enumerate(classes):
        values = top[pred == k]
        counts[c] = int(len(values))
        if len(values) >= min_count:
            thresholds[c] = round(float(np.quantile(values, quantile)), 4)
    strong = sum(int((top[pred == k] >= thresholds[c]).sum()) for k, c in enumerate(classes) if c in thresholds)
    stats = {"n": int(len(probs)), "predicted": counts,
             "strong_rate": round(strong / len(probs), 4) if len(probs) else 0.0}
    return thresholds, stats


def merge(meta: dict, thresholds: dict[str, float], stats: dict, quantile: float, source: str) -> dict:
    """モデルの .json に書く形。決められなかった印象は、前の境目を残す。"""
    old = dict(meta.get("strong_thresholds") or {})
    history = list(meta.get("strong_history") or [])
    history.append({"at": datetime.now().isoformat(timespec="seconds"), "source": source, "quantile": quantile,
                    "thresholds": thresholds, **stats})
    return meta | {
        "strong_thresholds": old | thresholds,
        "strong_quantile": quantile,
        "strong_calibration": {"source": source, **stats},
        "strong_history": history[-20:],  # 決め直した経過（新しい 20 回分）
    }
