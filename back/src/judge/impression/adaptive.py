"""「とても強い印象」の境目（レアのくつしたの閾値）を、判定のたびに自動で更新する。

考え方: 境目は「どのくらいの頻度でレアを出すか」を決める設定値。本番の手書きで、印象ごとに
「最近の判定のうち、確率が上位 (1 - quantile)（初期 3%）に入る値」を境目にする。判定のたびに、
その確率を印象ごとの一覧に足して、境目を計算し直す。

安全策（数字は settings.py で変えられる）:
- 一覧が STRONG_MIN_COUNT 件（初期 50）に満たない印象は、リリース前に決めた境目（モデルの .json の
  strong_thresholds。val ＋ test で決めたもの）を使う。最初の数件で境目が揺れないため。
- 一覧は最近の STRONG_WINDOW 件（初期 2,000）だけ。古い記録に引きずられないため。
- 境目は、リリース前の境目 − STRONG_MAX_SHIFT（初期 0.15）より下げない。同じ人の連打などで、
  レアが出すぎる値にならないため。上げるほうは制限しない（レアが減るだけで、出すぎることはない。
  リリース前の境目は手書きと見た目の違うデータで決めたもので、手書きでは低すぎることがあるため）。
- いま置いてあるモデルの判定だけを数える（モデルを差し替えたら、一覧は最初から）。

一覧はオブジェクト置き場（本番は R2）の impression/thresholds-<モデルの印>.json に置き、書き直すのは
STRONG_SAVE_INTERVAL_S 秒（初期 10 秒）に 1 回まで（R2 は同じキーへの書き込みを 1 秒に 1 回ほどに制限して
いるため）。眠る直前の数件が残らないことがあるが、最近 2,000 件の統計なので影響は小さい。コンテナが眠って起きたら、最初の判定で読み直す（コンテナは 1 つだけなので、書き込みはぶつからない）。
置き場に読み書きできなくても、判定は止めない（そのときは手元の一覧だけで続ける）。
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from datetime import datetime, timezone

import numpy as np

from src import storage

from ..settings import settings

log = logging.getLogger(__name__)


def _key(model_name: str) -> str:
    # 置き場のキーに使えるのは英小文字・数字・._- だけなので、モデルの名前はハッシュにする
    return f"impression/thresholds-{hashlib.sha1(model_name.encode()).hexdigest()[:16]}.json"


class AdaptiveThresholds:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.model_name: str | None = None
        self.tops: dict[str, list[float]] = {}
        self.saved_at = float("-inf")  # 最後に置き場へ書いた時刻（time.monotonic）

    def _load(self, model_name: str) -> None:
        """そのモデルの一覧を置き場から読む（モデルが変わったら読み直す）"""
        if self.model_name == model_name:
            return
        self.model_name, self.tops = model_name, {}
        try:
            data = storage.get_object(_key(model_name))
            if data:
                saved = json.loads(data)
                if saved.get("model") == model_name:
                    self.tops = {k: [float(x) for x in v] for k, v in saved.get("tops", {}).items()}
        except Exception:  # noqa: BLE001 - 読めなくても判定は続ける（空の一覧から始める）
            log.exception("境目の一覧を読めませんでした。空の一覧から始めます")

    def _body_if_due(self) -> tuple[str, bytes] | None:
        """書き直す時期なら、置き場のキーと中身を返す。呼ぶときは lock を取っておく"""
        now = time.monotonic()
        if now - self.saved_at < settings.strong_save_interval_s:
            return None
        self.saved_at = now
        body = json.dumps({
            "model": self.model_name,
            "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "tops": self.tops,
        }).encode("utf-8")
        return _key(self.model_name), body

    @staticmethod
    def _write(key: str, body: bytes) -> None:
        """置き場に書く。lock の外で呼ぶ（書き込みの間、ほかの判定を待たせない）"""
        try:
            storage.put_object(key, body)
        except Exception:  # noqa: BLE001 - 書けなくても判定は続ける
            log.exception("境目の一覧を書けませんでした")

    def threshold(self, label: str, prior: float) -> tuple[float, dict]:
        """いまの境目と、その出どころ（記録用）。呼ぶときは lock を取っておく"""
        values = self.tops.get(label, [])
        info = {"threshold_source": "prior", "threshold_n": len(values), "threshold_prior": prior}
        if len(values) < settings.strong_min_count:
            return prior, info
        q = float(np.quantile(values, settings.strong_quantile))
        low = max(0.0, prior - settings.strong_max_shift)
        return round(max(q, low), 4), info | {"threshold_source": "adaptive", "threshold_raw": round(q, 4)}

    def snapshot(self, model_name: str, priors: dict[str, float]) -> dict[str, dict]:
        """印象ごとの、いまの境目と件数（開発用の確認ページ向け）"""
        with self.lock:
            self._load(model_name)
            out = {}
            for label, prior in priors.items():
                threshold, info = self.threshold(label, prior)
                out[label] = {"threshold": threshold, **info}
            return out

    def judge(self, model_name: str, label: str, top: float, prior: float) -> tuple[bool, float, dict]:
        """この判定がとても強い印象か（境目は、この判定を足す前の一覧で決める）。そのあと一覧に足して保存する。"""
        with self.lock:
            self._load(model_name)
            threshold, info = self.threshold(label, prior)
            values = self.tops.setdefault(label, [])
            values.append(round(float(top), 4))
            del values[:-settings.strong_window]
            due = self._body_if_due()
        if due is not None:
            self._write(*due)
        return top >= threshold, threshold, info


ADAPTIVE = AdaptiveThresholds()


def reset() -> None:
    """手元の一覧を捨てる（テスト用。置き場の一覧は消さない）"""
    global ADAPTIVE
    ADAPTIVE = AdaptiveThresholds()
