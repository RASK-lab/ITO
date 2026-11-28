"""POST /api/drawings（画面の「確定」）から分析が呼ばれ、台帳のくつしたとメッセージが返り、
判定の中身が judgments/<id>.json に残ること。"""

import base64
import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from src import db, storage
from src.judge import catalog
from src.judge.impression import model as impression_model
from src.judge.impression.model import ImpressionPrediction
from src.judge.llm import client as llm_client
from src.judge.llm.schemas import SockComment
from src.main import app

from .helpers import from_reference


@pytest.fixture()
def api(tmp_path, monkeypatch):
    # 保存先を一時フォルダにする（手元の back/data を汚さない）
    monkeypatch.setattr(storage, "OBJECTS_DIR", tmp_path / "objects")
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "ito.sqlite3")

    async def no_ai(*a, **k):
        return None
    monkeypatch.setattr(llm_client, "comment", no_ai)
    return TestClient(app)


def _png_data_url(strokes, size=1024) -> str:
    image = Image.new("L", (size, size), 255)
    draw = ImageDraw.Draw(image)
    for s in strokes:
        draw.line([(float(x), float(y)) for x, y in s[:, :2]], fill=0, width=24)
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def _drawing(**kw):
    strokes = from_reference("と", scale=600, offset=(200, 200), **kw)
    return {
        "user_name": "テスト",
        "target": "と",
        "canvas": {"width": 1024, "height": 1024},
        "strokes": [{"pointerType": "pen", "points": [[float(x), float(y), int(t), 0.5] for x, y, t, _ in s]}
                    for s in strokes],
        "image": _png_data_url(strokes),
        "width": 1024,
        "height": 1024,
    }


def _fake_model(monkeypatch, label="kakkoii", strong=False):
    seen = {}

    def predict(image):
        seen["size"] = None if image is None else image.size
        probs = {c: 0.1 for c in catalog.MODEL_IMPRESSIONS} | {label: 0.7}
        return ImpressionPrediction(label=label, probs=probs, strong=strong, threshold=0.6, model="fake")
    monkeypatch.setattr(impression_model, "predict", predict)
    return seen


def _judgment(tmp_path, drawing_id):
    return json.loads((tmp_path / "objects" / "judgments" / f"{drawing_id}.json").read_text(encoding="utf-8"))


def test_drawing_uses_model_impression_and_records_judgment(api, monkeypatch, tmp_path):
    seen = _fake_model(monkeypatch, "kakkoii")
    r = api.post("/api/drawings", json=_drawing(noise=0.03, seed=1))
    assert r.status_code == 201, r.text
    body = r.json()
    assert seen["size"] == (1024, 1024)  # 送られた画像そのものを分類に使う
    sock = catalog.item(body["sock"]["id"])
    assert body["sock"]["image"].startswith("/socks/") and body["sock"]["rarity"] == sock["rarity"]
    assert sock["name"] in body["message"]  # AI なし → テンプレートの文
    # 応答には印象などの中身を出さない
    assert set(body) == {"id", "created_at", "sock", "message"}
    # 判定の中身が残る
    j = _judgment(tmp_path, body["id"])
    assert j["drawing_id"] == body["id"] and j["sock_id"] == body["sock"]["id"]
    assert j["impression"]["id"] == "kakkoii" and j["impression"]["source"] == "model"
    assert j["impression"]["probs"]["kakkoii"] == 0.7
    assert 1 <= j["quality"]["rank"] <= 5 and j["degraded"] is True
    if not catalog.is_rare(sock):
        c = sock["classification"]
        assert c["feature"] == "かっこいい" and c["beauty"] == j["quality"]["rank"]
    # 台帳（D1 の代わり）にも、くつしたとメッセージが記録されている
    import sqlite3
    row = sqlite3.connect(tmp_path / "ito.sqlite3").execute("select sock_id, message from drawings").fetchone()
    assert row == (body["sock"]["id"], body["message"])


def test_strong_impression_gives_rare_sock(api, monkeypatch, tmp_path):
    _fake_model(monkeypatch, "kawaii", strong=True)
    # お手本をなぞっただけの字は masterpiece になるので、少しゆがめる
    body = api.post("/api/drawings", json=_drawing(noise=0.08, seed=1)).json()
    j = _judgment(tmp_path, body["id"])
    assert j["special"] == "strong_impression", j["special_checks"]
    assert body["sock"]["id"] == catalog.STRONG_IMPRESSION_SOCKS["kawaii"]


def test_drawing_with_ai_uses_ai_comment(api, monkeypatch):
    _fake_model(monkeypatch)

    async def comment(png, sock_image, text):
        return SockComment(comment="あなたの「と」から、すてきな一足が編み上がりました。")

    monkeypatch.setattr(llm_client, "comment", comment)
    body = api.post("/api/drawings", json=_drawing(noise=0.03, seed=2)).json()
    assert body["message"] == "あなたの「と」から、すてきな一足が編み上がりました。"


def test_without_model_falls_back_to_algorithm(api, monkeypatch, tmp_path):
    monkeypatch.setattr(impression_model, "predict", lambda image: None)
    body = api.post("/api/drawings", json=_drawing(noise=0.03, seed=1)).json()
    j = _judgment(tmp_path, body["id"])
    assert j["impression"]["source"] == "algorithm" and j["impression"]["id"] in catalog.MODEL_IMPRESSIONS


def test_drawing_survives_analysis_crash(api, monkeypatch, tmp_path):
    from src import drawings

    def boom(*a, **k):
        raise RuntimeError("分析の不具合")
    monkeypatch.setattr(drawings, "judge_sync", boom)
    r = api.post("/api/drawings", json=_drawing())
    assert r.status_code == 201
    assert r.json()["sock"]["id"] in catalog.all_ids()
    assert not (tmp_path / "objects" / "judgments").exists()


def test_judgment_save_failure_does_not_stop(api, monkeypatch):
    _fake_model(monkeypatch)
    real_put = storage.put_object

    def put(key, data):
        if key.startswith("judgments/"):
            raise OSError("置き場の不具合")
        real_put(key, data)
    monkeypatch.setattr(storage, "put_object", put)
    assert api.post("/api/drawings", json=_drawing(noise=0.03, seed=1)).status_code == 201


def test_judge_sync_works_outside_server():
    from src.judge.service import judge_sync
    strokes = [{"pointerType": "mouse", "points": s.tolist()} for s in from_reference("と", noise=0.03, seed=3)]
    r = judge_sync(strokes, (512, 512))
    assert r.sock_id in catalog.all_ids() and r.comment
    assert r.record()["version"] == 1


def test_brush_is_accepted_and_recorded(api, monkeypatch, tmp_path):
    import gzip

    _fake_model(monkeypatch)
    payload = _drawing(noise=0.08, seed=1)
    payload["strokes"][0]["brush"] = {"type": "brush", "size": "thick"}
    payload["strokes"][1]["brush"] = {"type": "marker", "size": "thin"}
    body = api.post("/api/drawings", json=payload).json()
    assert _judgment(tmp_path, body["id"])["brushes"] == {"brush/thick": 1, "marker/thin": 1}
    # 線のデータ（R2 の drawings/<id>.json.gz）にも、線ごとのペンが残る
    saved = json.loads(gzip.decompress((tmp_path / "objects" / "drawings" / f"{body['id']}.json.gz").read_bytes()))
    assert saved["strokes"][0]["brush"] == {"type": "brush", "size": "thick"}
    # ペンの無い線（前の画面）も受け取る。知らないペンは受け取らない
    old = _drawing(noise=0.08, seed=1)
    assert api.post("/api/drawings", json=old).status_code == 201
    bad = _drawing(noise=0.08, seed=1)
    bad["strokes"][0]["brush"] = {"type": "crayon", "size": "thin"}
    assert api.post("/api/drawings", json=bad).status_code == 422
