"""分析の API（/api/judge/*、/api/socks、/api/refs/to、/api/dev/*）のテスト。"""

import dataclasses
import json

import pytest
from fastapi.testclient import TestClient

from src.judge import router as judge_router
from src.judge.llm import client as llm_client
from src.judge.llm.schemas import SockComment
from src.judge.settings import settings
from src.main import app

from .helpers import from_reference

api = TestClient(app)


def _payload(char="と", **kw):
    return {
        "canvas": {"width": 512, "height": 512},
        "strokes": [{"pointerType": "pen", "points": s.tolist()} for s in from_reference(char, **kw)],
    }


def _fake_impression(monkeypatch, label, strong=False):
    from src.judge.impression import model as impression_model
    from src.judge.impression.model import ImpressionPrediction

    probs = {c: 0.1 for c in ("kawaii", "kakkoii", "teinei", "koseiteki")} | {label: 0.7}
    monkeypatch.setattr(impression_model, "predict", lambda image: ImpressionPrediction(
        label=label, probs=probs, strong=strong, threshold=0.9, model="fake"))


@pytest.fixture()
def dev(monkeypatch):
    monkeypatch.setattr(judge_router, "settings", dataclasses.replace(settings, dev=True))


def test_health_still_works():
    assert api.get("/api/health").json()["status"] == "ok"


def test_health_loads_impression_model(monkeypatch):
    # Worker が起こしに来たときに、モデルも読み込んでおく（最初の判定を待たせない）
    from src.judge.impression import model as impression_model
    impression_model.reset()
    assert api.get("/api/health").status_code == 200
    assert impression_model._model is not None


def test_judge_endpoints_need_dev():
    # AI の費用がかかるので、ふだん（本番）は使えない
    assert api.post("/api/judge/full", json=_payload()).status_code == 404
    assert api.post("/api/judge/geometry", json=_payload()).status_code == 404
    assert api.post("/api/dev/samples", json=_payload()).status_code == 404
    assert api.get("/api/dev/playground").status_code == 404


def test_geometry_endpoint_returns_sock_and_comment(dev):
    body = api.post("/api/judge/geometry", json=_payload(noise=0.03, seed=1)).json()
    assert {"sock_id", "comment", "degraded"} <= set(body)
    assert body["degraded"] is True
    assert body["sock_id"] in [s["id"] for s in api.get("/api/socks").json()]


def test_points_with_and_without_pressure(dev):
    p = _payload()
    p["strokes"][0]["points"] = [q[:3] for q in p["strokes"][0]["points"]]
    assert api.post("/api/judge/geometry", json=p).status_code == 200


def test_invalid_point_is_rejected(dev):
    p = _payload()
    p["strokes"][0]["points"][0] = [1.0]
    assert api.post("/api/judge/geometry", json=p).status_code == 422


def test_socks_list():
    socks = api.get("/api/socks").json()
    assert len(socks) == 34
    assert {"id", "name", "image", "classification"} <= set(socks[0])


def test_refs_endpoint():
    assert api.get("/api/refs/to").json()["char"] == "と"


def test_full_with_llm(dev, monkeypatch):
    seen = {}

    async def comment(png, sock_image, text):
        seen["text"] = text
        return SockComment(comment="あなたの丁寧な「と」から編み上がった一足です。")

    _fake_impression(monkeypatch, "teinei")
    monkeypatch.setattr(llm_client, "comment", comment)
    body = api.post("/api/judge/full", json=_payload(noise=0.08, seed=1)).json()
    assert body["degraded"] is False
    assert body["comment"] == "あなたの丁寧な「と」から編み上がった一足です。"
    assert "この「と」の性格" in seen["text"]
    assert "編み上がった" in seen["text"] and "選ばれた" not in seen["text"]
    assert "靴下の見た目" in seen["text"]


def test_developer_words_trigger_rewrite_then_template(dev, monkeypatch):
    calls = []

    async def comment(png, sock_image, text):
        calls.append(text)
        return SockComment(comment="この文字は可愛いと判定され、この靴下に関連づけられました。")

    monkeypatch.setattr(llm_client, "comment", comment)
    body = api.post("/api/judge/full", json=_payload(noise=0.03, seed=1)).json()
    assert len(calls) == 2                      # 1回だけ書き直させる
    assert "使わない言葉" in calls[1]
    assert "判定" not in body["comment"] and "関連" not in body["comment"]  # 最後はテンプレート文
    assert body["degraded"] is True


def test_dev_status_and_judgment(dev, monkeypatch, tmp_path):
    from src import storage
    assert api.get("/api/dev/status").json()["llm"]["daily_limit"] > 0
    storage.put_object("judgments/" + "a" * 32 + ".json", b'{"sock_id": "WORN-01"}')
    assert api.get("/api/dev/judgments/" + "a" * 32).json() == {"sock_id": "WORN-01"}
    assert api.get("/api/dev/judgments/" + "b" * 32).status_code == 404
    assert api.get("/api/dev/judgments/../x").status_code == 404


def test_dev_status_and_judgment_need_dev():
    assert api.get("/api/dev/status").status_code == 404
    assert api.get("/api/dev/judgments/" + "a" * 32).status_code == 404


def test_message_must_mention_impression(dev, monkeypatch):
    # 印象に触れていない文 → 1 回だけ書き直させる → 触れていれば使う
    calls = []

    async def comment(png, sock_image, text):
        calls.append(text)
        return SockComment(comment="すてきな一足が編み上がりました。" if len(calls) == 1
                           else "あなたのかっこいい「と」から、すてきな一足が編み上がりました。")

    _fake_impression(monkeypatch, "kakkoii")
    monkeypatch.setattr(llm_client, "comment", comment)
    body = api.post("/api/judge/full", json=_payload(noise=0.08, seed=1)).json()
    assert len(calls) == 2 and "「かっこいい」に触れていませんでした" in calls[1]
    assert body["degraded"] is False and "かっこいい" in body["comment"]


def test_message_without_impression_twice_falls_back_to_template(dev, monkeypatch):
    async def comment(png, sock_image, text):
        return SockComment(comment="すてきな一足が編み上がりました。")

    for label, word in (("kawaii", "可愛"), ("teinei", "丁寧"), ("koseiteki", "個性")):
        _fake_impression(monkeypatch, label)
        monkeypatch.setattr(llm_client, "comment", comment)
        body = api.post("/api/judge/full", json=_payload(noise=0.08, seed=1)).json()
        assert body["degraded"] is True and word in body["comment"]   # テンプレートの文には印象が入る


def test_strong_impression_rare_also_mentions_impression(dev, monkeypatch):
    calls = []

    async def comment(png, sock_image, text):
        calls.append(text)
        return SockComment(comment="とびきり丁寧な書きぶりが、白銀の一足になりました。")

    _fake_impression(monkeypatch, "teinei", strong=True)
    monkeypatch.setattr(llm_client, "comment", comment)
    body = api.post("/api/judge/full", json=_payload(noise=0.08, seed=1)).json()
    assert body["sock_id"] == "RARE-13" and body["degraded"] is False and len(calls) == 1
    assert "この「と」の性格" in calls[0]


def test_algorithm_rare_does_not_need_impression(dev, monkeypatch):
    # アルゴリズムだけで決まるレア（ここでは一筆書き）は、印象を AI に渡さず、触れなくてよい
    calls = []

    async def comment(png, sock_image, text):
        calls.append(text)
        return SockComment(comment="一本の糸で編み上がった、不思議な一足です。")

    _fake_impression(monkeypatch, "kawaii")
    monkeypatch.setattr(llm_client, "comment", comment)
    payload = _payload(noise=0.08, seed=1)
    payload["strokes"] = payload["strokes"][:1]
    body = api.post("/api/judge/full", json=payload).json()
    assert body["degraded"] is False and len(calls) == 1
    assert "この「と」の性格" not in calls[0]


def test_analysis_needs_passcode(monkeypatch):
    import hashlib
    from src import storage

    monkeypatch.setenv("ANALYSIS_PASSCODE", "ok-pass")
    storage.put_object("judgments/" + "c" * 32 + ".json", b'{"sock_id": "RARE-01"}')
    assert api.get("/api/analysis/status").status_code == 401
    assert api.get("/api/analysis/status", headers={"X-Analysis-Passcode": "x"}).status_code == 401
    h = {"X-Analysis-Passcode": "ok-pass"}
    assert api.get("/api/analysis/status", headers=h).json()["llm"]["daily_limit"] > 0
    assert api.get("/api/analysis/judgments/" + "c" * 32, headers=h).json() == {"sock_id": "RARE-01"}
    assert api.get("/api/analysis/judgments/../x", headers=h).status_code == 404
    # 合言葉がリポジトリの設定どおりでも使える
    monkeypatch.delenv("ANALYSIS_PASSCODE")
    from src.judge import router as r
    expected = json.loads(r._ANALYSIS_CONFIG.read_text(encoding="utf-8"))["passcode_sha256"]
    assert len(expected) == 64 and expected != hashlib.sha256(b"").hexdigest()
