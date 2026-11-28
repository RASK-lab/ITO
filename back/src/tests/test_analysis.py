import numpy as np
import pytest

from src.judge import catalog, comments, engine
from src.judge.analysis import axes, population, rare
from src.judge.analysis.strokes import prepare_input

from .helpers import from_reference

TAP = np.array([[260.0, 20.0, 5000.0, 0.5], [261.0, 21.0, 5010.0, 0.5]])


def _analyze(strokes, device="pen", canvas=(512, 512)):
    return engine.analyze([s.tolist() for s in strokes], [device] * len(strokes), canvas)


def test_tap_is_ignored():
    s = from_reference("と")
    inp = prepare_input([x.tolist() for x in s] + [TAP.tolist()], ["pen"] * 3, (512, 512))
    assert inp.ignored == [2]
    assert len(inp.kept) == 2


def test_tap_keeps_impression_candidates():
    s = from_reference("と", noise=0.03, seed=1)
    a = _analyze(s)
    b = _analyze(s + [TAP])
    assert b.inp.ignored == [2]
    assert a.axes.candidates[:2] == b.axes.candidates[:2] or a.axes.candidates[0] in b.axes.candidates


def test_to_is_recognized_and_others_are_not():
    assert _analyze(from_reference("と", noise=0.03, seed=2)).is_to_geometry
    for ch in ("ト", "こ"):
        assert not _analyze(from_reference(ch)).is_to_geometry


def test_candidates_are_three_distinct_impressions():
    a = _analyze(from_reference("と", noise=0.03, seed=4))
    assert len(a.axes.candidates) == 3
    assert len(set(a.axes.candidates)) == 3
    assert all(c in axes.IMPRESSIONS for c in a.axes.candidates)


def test_axes_pair_opposites():
    seen = set()
    for pos, neg, _ in axes.AXES.values():
        seen |= {pos, neg}
    assert seen == set(axes.IMPRESSIONS)


def test_sharper_turn_is_less_kawaii():
    base = from_reference("と")
    sharp = [s.copy() for s in base]
    k = int(np.argmin(sharp[1][:, 0]))
    sharp[1][max(k - 3, 0):k + 4, 0] -= 25
    assert _analyze(base).axes.scores["roundness"] > _analyze(sharp).axes.scores["roundness"]


def test_slow_writing_is_more_careful():
    fast = from_reference("と")
    slow = [s.copy() for s in fast]
    for s in slow:
        s[:, 2] *= 3
    assert _analyze(slow).axes.scores["carefulness"] > _analyze(fast).axes.scores["carefulness"]


def test_wider_is_warmer():
    base = from_reference("と")
    wide = [s.copy() for s in base]
    for s in wide:
        s[:, 0] = 256 + (s[:, 0] - 256) * 1.5
    assert _analyze(wide).axes.scores["warmth"] > _analyze(base).axes.scores["warmth"]


def _prediction(label="kawaii", strong=False):
    from src.judge.impression.model import ImpressionPrediction
    probs = {c: 0.1 for c in catalog.MODEL_IMPRESSIONS} | {label: 0.7}
    return ImpressionPrediction(label=label, probs=probs, strong=strong, threshold=0.8, model="test")


def test_decide_uses_model_impression():
    a = _analyze(from_reference("と", noise=0.03, seed=5))
    for imp in catalog.MODEL_IMPRESSIONS:
        d = engine.decide(a, _prediction(imp))
        assert d["impression"] == imp and d["impression_source"] == "model"


def test_without_model_impression_comes_from_algorithm_in_model_classes():
    for seed in range(5):
        a = _analyze(from_reference("と", noise=0.03, seed=seed))
        d = engine.decide(a, None)
        assert d["impression"] in catalog.MODEL_IMPRESSIONS and d["impression_source"] == "algorithm"


@pytest.mark.parametrize("score,rank", [(0, 1), (30.9, 1), (31, 2), (50, 3), (58, 4), (68.9, 4), (69, 5), (100, 5)])
def test_quality_rank(score, rank):
    assert engine.quality_rank(score) == rank


def test_special_writing():
    base = dict(is_to=True, n_strokes=2, order_reversed=False,
                features={"duration": 1.5, "size": 0.5, "sloppiness": 0}, axis_scores={"a": 1.0}, quality=60)
    assert rare.judge(**base)[0] is None
    assert rare.judge(**{**base, "is_to": False})[0] == "not_to"
    assert rare.judge(**{**base, "n_strokes": 1})[0] == "one_stroke"
    assert rare.judge(**{**base, "order_reversed": True})[0] == "reversed_order"
    assert rare.judge(**{**base, "quality": 97})[0] == "masterpiece"
    assert rare.judge(**{**base, "features": {"duration": 0.3, "size": 0.5}})[0] == "very_fast"
    assert rare.judge(**{**base, "features": {"duration": 0.55, "size": 0.5}})[0] is None
    assert rare.judge(**{**base, "features": {"duration": 61, "size": 0.5}})[0] == "very_slow"
    assert rare.judge(**{**base, "features": {"duration": 30, "size": 0.5}})[0] is None
    assert rare.judge(**{**base, "features": {"duration": 1.5, "size": 0.04}})[0] == "very_small"
    assert rare.judge(**{**base, "features": {"duration": 1.5, "size": 0.97}})[0] == "very_large"
    assert rare.judge(**{**base, "features": {"duration": 1.5, "size": 0.5, "sloppiness": 3}})[0] == "many_taps"
    assert rare.judge(**{**base, "axis_scores": {"a": 0.1, "b": -0.2}})[0] == "balanced"
    assert rare.judge(**{**base, "strong_impression": True})[0] == "strong_impression"
    # アルゴリズムの特別な書き方が先、とても強い印象は balanced より先
    assert rare.judge(**{**base, "strong_impression": True, "n_strokes": 1})[0] == "one_stroke"
    assert rare.judge(**{**base, "strong_impression": True, "axis_scores": {"a": 0.1}})[0] == "strong_impression"
    assert set(rare.NOTES) == set(rare.judge(**base)[1]) == set(rare.ORDER)


def test_catalog_is_complete():
    assert catalog.check() == []
    ids = catalog.all_ids()
    assert len(ids) == 34 and len(set(ids)) == 34   # 印象 4 種 × 綺麗さ 5 段の 20 足 ＋ 幻 14 足
    # 台帳の幻は、どれも分析の特別な書き方で出せる
    for sid in ids:
        it = catalog.item(sid)
        if catalog.is_rare(it):
            special = it["classification"]["special"]
            key = next((k for k, v in catalog.SPECIAL_ALIASES.items() if v == special), special)
            assert catalog.rare_sock_id(key) == sid


def test_every_cell_maps_to_its_sock():
    seen = set()
    # 台帳にあるのは、分類モデルが出す 4 種の印象の列（20 マス）
    for imp in catalog.MODEL_IMPRESSIONS:
        for q in (1, 2, 3, 4, 5):
            sid = catalog.sock_id(q, imp)
            c = catalog.item(sid)["classification"]
            assert catalog.FEATURE_TO_IMPRESSION[c["feature"]] == imp and c["beauty"] == q
            seen.add(sid)
    assert len(seen) == 20


def test_template_comment_uses_sock_name():
    for sid in catalog.all_ids():
        it = catalog.item(sid)
        if catalog.is_rare(it):
            text = comments.template_comment(sid, "kawaii", it["classification"]["special"])
        else:
            text = comments.template_comment(sid, catalog.FEATURE_TO_IMPRESSION[it["classification"]["feature"]])
        assert it["name"] in text
    for imp, sid in catalog.STRONG_IMPRESSION_SOCKS.items():
        assert catalog.item(sid)["name"] in comments.template_comment(sid, imp, "strong_impression")


def test_decided_sock_matches_rank_and_impression():
    # お手本をなぞっただけの字は「お手本のように見事」（masterpiece）になるので、少しゆがめる
    a = _analyze(from_reference("と", noise=0.08, seed=1))
    d = engine.decide(a, _prediction("teinei"))
    assert d["special"] is None, d["special_checks"]
    c = catalog.item(d["sock_id"])["classification"]
    assert c["beauty"] == d["quality_rank"]
    assert catalog.FEATURE_TO_IMPRESSION[c["feature"]] == "teinei"


def test_strong_impression_gives_its_rare_sock():
    a = _analyze(from_reference("と", noise=0.08, seed=1))
    for imp, sid in catalog.STRONG_IMPRESSION_SOCKS.items():
        d = engine.decide(a, _prediction(imp, strong=True))
        assert d["special"] == "strong_impression" and d["sock_id"] == sid and d["rare"]


def test_percentile_text():
    assert "上位" in population.describe("speed", 2.0, population.zscore("speed", 2.0))
    assert "計測できず" in population.describe("pressure", None, 0.0)


def test_rare_sock_is_used_when_designed(monkeypatch):
    rare_item = {"id": "RARE-TEST", "level": 7, "rarity": "幻", "name": "テストのレア", "comment": "説明",
                 "image": "/socks/rare-test.webp", "classification": {"special": "reversed_order"}}
    items = tuple(catalog._items_tuple()) + (rare_item,)
    monkeypatch.setattr(catalog, "_items_tuple", lambda: items)
    catalog.clear_cache()
    try:
        assert catalog.check() == []
        a = _analyze(from_reference("と", order=[1, 0]))
        d = engine.decide(a, None)
        assert d["special"] == "reversed_order" and d["sock_id"] == "RARE-TEST" and d["rare"]
        assert "テストのレア" in comments.template_comment(d["sock_id"], d["impression"], d["special"])
    finally:
        monkeypatch.undo()
        catalog.clear_cache()


def test_without_rare_designs_regular_sock_is_used(monkeypatch):
    items = tuple(it for it in catalog._items_tuple() if not catalog.is_rare(it))
    monkeypatch.setattr(catalog, "_items_tuple", lambda: items)
    catalog.clear_cache()
    try:
        a = _analyze(from_reference("と", order=[1, 0]))
        d = engine.decide(a, None)
        assert d["special"] == "reversed_order" and not d["rare"]
        assert not catalog.is_rare(catalog.item(d["sock_id"]))
    finally:
        monkeypatch.undo()
        catalog.clear_cache()


def test_image_source_prefers_local_then_url(monkeypatch, tmp_path):
    (tmp_path / "regal-05.png").write_bytes(b"x")
    monkeypatch.setenv("SOCK_IMAGE_DIR", str(tmp_path))
    assert catalog.image_source("REGAL-05") == tmp_path / "regal-05.png"
    monkeypatch.setattr(catalog, "image_path", lambda sid: None)
    from src.judge.settings import Settings
    monkeypatch.setattr(catalog, "settings", Settings(sock_image_base_url="https://example.com/"))
    assert catalog.image_source("REGAL-05") == "https://example.com/socks/regal-05.webp"


def test_dedicated_strong_impression_sock_is_preferred(monkeypatch):
    item = {"id": "RARE-11", "level": 7, "rarity": "幻", "name": "とびきり可愛い靴下", "comment": "説明",
            "image": "/socks/rare-11.webp", "classification": {"special": "strong_kawaii", "review": {"reason": "…"}}}
    items = tuple(catalog._items_tuple()) + (item,)
    monkeypatch.setattr(catalog, "_items_tuple", lambda: items)
    catalog.clear_cache()
    try:
        assert catalog.check() == []
        assert catalog.rare_sock_id("strong_impression", "kawaii") == "RARE-11"
        assert catalog.rare_sock_id("strong_impression", "teinei") == catalog.STRONG_IMPRESSION_SOCKS["teinei"]
    finally:
        monkeypatch.undo()
        catalog.clear_cache()
