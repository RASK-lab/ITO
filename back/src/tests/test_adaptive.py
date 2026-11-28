"""「とても強い印象」の境目の自動更新（back/src/judge/impression/adaptive.py）のテスト。"""

import dataclasses
import json

import pytest

from src import storage
from src.judge.impression import adaptive
from src.judge.impression import model as impression_model
from src.judge.impression.model import ImpressionPrediction
from src.judge.settings import settings


@pytest.fixture()
def small(monkeypatch):
    # 少ない件数で試せるようにする（5 件から自動、最近 10 件、上位 20%、前の値 ± 0.15）
    # 置き場への書き直しは間引かない（間引きは test_saves_are_throttled で確かめる）
    s = dataclasses.replace(settings, strong_min_count=5, strong_window=10, strong_quantile=0.8,
                            strong_max_shift=0.15, strong_auto=True, strong_save_interval_s=0)
    monkeypatch.setattr(adaptive, "settings", s)
    monkeypatch.setattr(impression_model, "settings", s)
    return s


def test_uses_prior_until_enough_then_adapts(small):
    a = adaptive.ADAPTIVE
    for _ in range(5):
        strong, threshold, info = a.judge("m1", "kawaii", 0.70, prior=0.80)
        assert threshold == 0.80 and info["threshold_source"] == "prior" and not strong
    # 5 件たまったので、本番の確率（全部 0.70）から決める → 0.70。0.70 は境目以上なのでレア
    strong, threshold, info = a.judge("m1", "kawaii", 0.70, prior=0.80)
    assert info["threshold_source"] == "adaptive" and threshold == 0.70 and strong
    # ほかの印象は、まだ前の値
    assert a.judge("m1", "teinei", 0.70, prior=0.80)[1] == 0.80


def test_threshold_stays_near_prior(small):
    a = adaptive.ADAPTIVE
    for _ in range(10):
        a.judge("m1", "kawaii", 0.30, prior=0.80)  # 連打などで、とても低い確率ばかり
    _, threshold, info = a.judge("m1", "kawaii", 0.30, prior=0.80)
    assert threshold == pytest.approx(0.65) and info["threshold_raw"] == 0.30  # 0.80 - 0.15 より下げない


def test_window_keeps_recent_only(small):
    a = adaptive.ADAPTIVE
    for _ in range(10):
        a.judge("m1", "kawaii", 0.70, prior=0.75)
    for _ in range(10):
        a.judge("m1", "kawaii", 0.85, prior=0.75)
    assert a.tops["kawaii"] == [0.85] * 10 and a.judge("m1", "kawaii", 0.85, prior=0.75)[1] == 0.85


def test_list_is_saved_and_reloaded_per_model(small, tmp_path):
    for _ in range(6):
        adaptive.ADAPTIVE.judge("m1", "kawaii", 0.70, prior=0.80)
    saved = json.loads(storage.get_object(adaptive._key("m1")))
    assert saved["model"] == "m1" and len(saved["tops"]["kawaii"]) == 6
    # コンテナが眠って起きた（手元の一覧が消えた）→ 置き場から読み直す
    adaptive.reset()
    assert adaptive.ADAPTIVE.judge("m1", "kawaii", 0.70, prior=0.80)[2]["threshold_source"] == "adaptive"
    # モデルが変わったら最初から
    assert adaptive.ADAPTIVE.judge("m2", "kawaii", 0.70, prior=0.80)[2]["threshold_source"] == "prior"


def test_saves_are_throttled(small, monkeypatch):
    # R2 は同じキーへの書き込みを 1 秒に 1 回ほどに制限しているので、続けて判定しても書くのは間隔ごとに 1 回
    monkeypatch.setattr(adaptive, "settings", dataclasses.replace(small, strong_save_interval_s=10))
    writes = []
    put = storage.put_object
    monkeypatch.setattr(storage, "put_object", lambda key, data: (writes.append(key), put(key, data)))
    clock = [100.0]
    monkeypatch.setattr(adaptive.time, "monotonic", lambda: clock[0])
    for _ in range(5):
        adaptive.ADAPTIVE.judge("m1", "kawaii", 0.70, prior=0.80)
    assert len(writes) == 1                      # 最初の 1 回だけ
    clock[0] += 10
    adaptive.ADAPTIVE.judge("m1", "kawaii", 0.70, prior=0.80)
    assert len(writes) == 2                      # 間隔が過ぎたら、その時点の一覧（6 件）を書く
    assert len(json.loads(storage.get_object(adaptive._key("m1")))["tops"]["kawaii"]) == 6


def test_storage_failure_does_not_stop(small, monkeypatch):
    def broken(*a, **k):
        raise OSError("置き場の不具合")
    monkeypatch.setattr(storage, "get_object", broken)
    monkeypatch.setattr(storage, "put_object", broken)
    strong, threshold, _ = adaptive.ADAPTIVE.judge("m1", "kawaii", 0.95, prior=0.80)
    assert strong and threshold == 0.80


class _FakeModel:
    name = "fake@1"

    def predict(self, image):
        return ImpressionPrediction(label="kawaii", probs={"kawaii": 0.7, "kakkoii": 0.1, "teinei": 0.1,
                                                          "koseiteki": 0.1},
                                    strong=False, threshold=0.8, model=self.name)


def test_predict_uses_adaptive_threshold(small, monkeypatch):
    monkeypatch.setattr(impression_model, "get_model", lambda: _FakeModel())
    results = [impression_model.predict(object()) for _ in range(6)]
    assert [r.strong for r in results] == [False] * 5 + [True]  # 6 回目から本番の確率で決まる
    assert results[-1].extra["threshold_source"] == "adaptive" and results[-1].threshold == 0.7


def test_auto_can_be_turned_off(small, monkeypatch):
    monkeypatch.setattr(impression_model, "settings", dataclasses.replace(small, strong_auto=False))
    monkeypatch.setattr(impression_model, "get_model", lambda: _FakeModel())
    results = [impression_model.predict(object()) for _ in range(8)]
    assert not any(r.strong for r in results) and all(r.threshold == 0.8 for r in results)


def test_threshold_can_rise_above_prior(small):
    # 手書きでは確率が高めに出て、リリース前の境目では低すぎることがある → 上げるのは制限しない
    a = adaptive.ADAPTIVE
    for _ in range(10):
        a.judge("m1", "teinei", 0.97, prior=0.70)
    strong, threshold, info = a.judge("m1", "teinei", 0.90, prior=0.70)
    assert threshold == 0.97 and not strong
