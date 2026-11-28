"""ラベル付けの API（back/src/labeling.py）のテスト。back/ で: python -m pytest src/tests"""

import hashlib

import pytest
from fastapi.testclient import TestClient

from src import labeling, storage
from src.main import app

PASSCODE = "test-pass"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    # 置き場を一時フォルダにし、記録を空から始める
    monkeypatch.setattr(storage, "OBJECTS_DIR", tmp_path / "objects")
    monkeypatch.setattr(labeling, "STORE", labeling._Store())
    monkeypatch.setitem(labeling.CONFIG, "passcode_sha256", hashlib.sha256(PASSCODE.encode()).hexdigest())
    monkeypatch.delenv("LABEL_PASSCODE", raising=False)
    return TestClient(app)


H = {"X-Label-Passcode": PASSCODE}


def test_passcode_is_required(client):
    assert client.get("/api/label/config").json()["passcode_required"] is True
    assert client.get("/api/label/next", params={"rater": "a"}).status_code == 401
    assert client.get("/api/label/next", params={"rater": "a"}, headers={"X-Label-Passcode": "x"}).status_code == 401
    assert client.get("/api/label/next", params={"rater": "a"}, headers=H).status_code == 200


def test_label_flow_and_reload(client, monkeypatch):
    first = client.get("/api/label/next", params={"rater": "さとう"}, headers=H).json()
    item_id = first["item"]["id"]
    assert first["item"]["image"].startswith("/label/img/")
    r = client.post("/api/label/labels", json={"rater": "さとう", "item_id": item_id, "label": "kawaii", "ms": 900},
                    headers=H)
    assert r.status_code == 200
    # 1 枚に 1 人なので、付いた画像はだれにも出さない。進み具合はみんなで共通
    for rater in ("さとう", "すずき"):
        data = client.get("/api/label/next", params={"rater": rater}, headers=H).json()
        assert data["item"]["id"] != item_id
        assert data["progress"]["done"] == 1 and data["progress"]["total"] == len(labeling.ITEMS)
    assert client.get("/api/label/mine", params={"rater": "さとう", "item_id": item_id},
                      headers=H).json()["label"] == "kawaii"
    # コンテナが眠って起きた（記録を置き場から読み直す）ときも残っている
    monkeypatch.setattr(labeling, "STORE", labeling._Store())
    export = client.get("/api/label/export", headers=H).json()
    assert [(x["item_id"], x["rater"], x["label"]) for x in export["labels"]] == [(item_id, "さとう", "kawaii")]
    assert client.get("/api/label/stats", headers=H).json()["per_rater"] == {"さとう": 1}


def test_rejects_bad_input(client):
    item_id = labeling.ITEMS[0]["id"]
    bad = [{"rater": "", "item_id": item_id, "label": "kawaii"},
           {"rater": "a", "item_id": "nope", "label": "kawaii"},
           {"rater": "a", "item_id": item_id, "label": "nope"}]
    for body in bad:
        assert client.post("/api/label/labels", json=body, headers=H).status_code == 422


def test_items_are_shared_without_overlap(client):
    # 同時に開いている人には、別々の画像を出す
    ids = [client.get("/api/label/next", params={"rater": r}, headers=H).json()["item"]["id"] for r in "abcd"]
    assert len(set(ids)) == 4
    assert client.get("/api/label/progress", headers=H).json() == {"done": 0, "total": len(labeling.ITEMS), "active": 4}
    # 次の画像をもらうと、前の画像はほかの人に回せるようになる（1 人が押さえるのは 1 枚だけ）
    client.get("/api/label/next", params={"rater": "a", "skip": ids[0]}, headers=H)
    reserved = [i for i, by in labeling.STORE.reserved.items() if "a" in by]
    assert len(reserved) == 1 and reserved[0] != ids[0]


def test_batch_saves_in_one_write_and_skips_bad(client, monkeypatch):
    ids = [i["id"] for i in labeling.ITEMS[:3]]
    writes = []
    put = storage.put_object
    monkeypatch.setattr(storage, "put_object", lambda key, data: (writes.append(key), put(key, data)))
    body = {"rater": "たなか", "labels": [
        {"item_id": ids[0], "label": "kawaii", "ms": 100},
        {"item_id": ids[1], "label": "nope", "ms": 100},          # ラベルの種類がない → 飛ばす
        {"item_id": "nope", "label": "kawaii", "ms": 100},        # 画像がない → 飛ばす
        {"item_id": ids[2], "label": "kawaii", "ms": 100},
        {"item_id": ids[0], "label": "teinei", "ms": 200},        # 同じ画像はあとのほうで上書き
    ]}
    r = client.post("/api/label/labels/batch", json=body, headers=H)
    assert r.status_code == 200
    assert r.json() == {"ok": True, "saved": 3, "skipped": [ids[1], "nope"]}
    # 1 人分のファイルは 1 回だけ書く（初めての人なので raters.json も 1 回）
    assert sorted(k.rsplit("/", 1)[-1] for k in writes) == sorted(
        [labeling._rater_key("たなか") + ".json", "raters.json"])
    mine = lambda i: client.get("/api/label/mine", params={"rater": "たなか", "item_id": i}, headers=H).json()["label"]
    assert mine(ids[0]) == "teinei" and mine(ids[2]) == "kawaii" and mine(ids[1]) is None
    # 合言葉が要る・空の送信は受けない
    assert client.post("/api/label/labels/batch", json=body).status_code == 401
    assert client.post("/api/label/labels/batch", json={"rater": "a", "labels": []}, headers=H).status_code == 422


def test_keep_holds_items_even_after_restart(client):
    nxt = lambda rater, ids="": client.get(
        "/api/label/next", params={"rater": rater, "skip": ids, "keep": ids}, headers=H).json()["item"]["id"]
    shown = nxt("a")
    ahead = nxt("a", shown)                      # 表示中を押さえたまま先読み
    # デプロイでコンテナが入れ替わり、予約が消えた
    labeling.STORE.reserved.clear()
    again = nxt("a", f"{shown},{ahead}")          # keep で押さえ直す
    others = set()
    for _ in range(6):
        others.add(nxt("b", ",".join(others)))
    assert not ({shown, ahead, again} & others)


def test_writes_do_not_block_others(client, monkeypatch):
    # 置き場への書き込みが遅くても、ほかの人の「次の画像」は待たされない
    import threading
    import time as _time

    put = storage.put_object
    monkeypatch.setattr(storage, "put_object", lambda key, data: (_time.sleep(1.0), put(key, data)))
    item_id = client.get("/api/label/next", params={"rater": "a"}, headers=H).json()["item"]["id"]
    t = threading.Thread(target=lambda: client.post(
        "/api/label/labels/batch", json={"rater": "a", "labels": [{"item_id": item_id, "label": "kawaii"}]},
        headers=H))
    t.start()
    _time.sleep(0.2)                             # a の書き込みが始まってから
    start = _time.perf_counter()
    assert client.get("/api/label/next", params={"rater": "b"}, headers=H).status_code == 200
    assert _time.perf_counter() - start < 0.5
    t.join()


def test_no_duplicate_items():
    # 同じ画像は除いてある（ml/tools/build_label_site.py）
    assert len({i["id"] for i in labeling.ITEMS}) == len(labeling.ITEMS)
    assert labeling.CONFIG["target_ratings"]["default"] == 1
