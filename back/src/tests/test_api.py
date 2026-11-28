"""分析の API（/api/judge/*、/api/socks、/api/refs/to、/api/dev/*）のテスト。"""

import dataclasses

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


@pytest.fixture()
def dev(monkeypatch):
    monkeypatch.setattr(judge_router, "settings", dataclasses.replace(settings, dev=True))


def test_health_still_works():
    assert api.get("/api/health").json()["status"] == "ok"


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
    assert len(socks) == 60
    assert {"id", "name", "image", "classification"} <= set(socks[0])


def test_refs_endpoint():
    assert api.get("/api/refs/to").json()["char"] == "と"


def test_full_with_llm(dev, monkeypatch):
    seen = {}

    async def comment(png, sock_image, text):
        seen["text"] = text
        return SockComment(comment="あなたの「と」から編み上がった一足です。")

    monkeypatch.setattr(llm_client, "comment", comment)
    body = api.post("/api/judge/full", json=_payload(noise=0.03, seed=1)).json()
    assert body["degraded"] is False
    assert body["comment"] == "あなたの「と」から編み上がった一足です。"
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
