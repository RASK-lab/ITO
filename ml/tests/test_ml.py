"""学習データまわりのテスト。リポジトリの直下で: python -m pytest ml/tests"""

import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML))
sys.path.insert(0, str(ML / "tools"))
sys.path.insert(0, str(ML.parent / "back"))

from ito_ml.preprocess import IMAGE_SIZE, normalize, render_strokes  # noqa: E402


def _drawing(dark_background: bool) -> Image.Image:
    bg, fg = (0, 255) if dark_background else (255, 0)
    image = Image.new("L", (200, 120), bg)
    ImageDraw.Draw(image).rectangle((20, 30, 60, 90), fill=fg)
    return image


def test_normalize_crops_centers_and_fixes_polarity():
    for dark in (False, True):
        out = np.asarray(normalize(_drawing(dark)))
        assert out.shape == (IMAGE_SIZE, IMAGE_SIZE)
        assert out[0, 0] == 255 and out[IMAGE_SIZE // 2, IMAGE_SIZE // 2] == 0  # 白地に黒、字は中央
        ys, xs = np.nonzero(out < 128)
        # 縦長の四角は、縦がほぼ枠いっぱい（余白の分だけ小さい）
        assert 0.7 < (ys.max() - ys.min()) / IMAGE_SIZE < 0.8


def test_blank_image_stays_blank():
    assert np.asarray(normalize(Image.new("L", (50, 50), 255))).min() == 255


def test_render_strokes():
    strokes = [{"pointerType": "mouse", "points": [[100, 100, 0, 0.5], [900, 900, 50, 0.5]]}]
    out = np.asarray(normalize(render_strokes(strokes, 1024)))
    assert out.min() == 0


def test_etl8g_record_is_parsed(tmp_path):
    import import_etl

    fmt = ">2H8sI4B4H2B30x8128s11x"
    # 字の部分だけ明るい（ETL と同じく、暗い地に明るい字）16 階調の画像
    pixels = np.zeros((127, 128), dtype=np.uint8)
    pixels[30:90, 40:80] = 15
    packed = ((pixels.flatten()[0::2] << 4) | pixels.flatten()[1::2]).astype(np.uint8).tobytes()
    to = struct.pack(fmt, 7, 0x2448, b"A.TO    ", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, packed)
    other = struct.pack(fmt, 7, 0x2422, b"A.A     ", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, packed)
    path = tmp_path / "ETL8G_01"
    path.write_bytes(other + to)
    found = import_etl.parse(path, *import_etl.FORMATS[0])
    assert [sheet for sheet, _ in found] == ["7"]
    out = np.asarray(normalize(found[0][1]))
    assert out[0, 0] == 255 and out[IMAGE_SIZE // 2, IMAGE_SIZE // 2] < 50


def test_split_is_stable_and_by_group():
    import export_dataset

    assert export_dataset.split_of("gf:Noto Sans JP") == export_dataset.split_of("gf:Noto Sans JP")
    splits = [export_dataset.split_of(f"g{i}") for i in range(2000)]
    assert 0.75 < splits.count("train") / 2000 < 0.85


def test_fleiss_kappa():
    from src import labeling_core

    cats = ["a", "b"]
    assert labeling_core.fleiss_kappa([{"a": 4}, {"b": 4}, {"a": 4}], cats) == 1.0
    assert labeling_core.fleiss_kappa([{"a": 1}], cats) is None


def test_find_duplicates(tmp_path, monkeypatch):
    from ito_ml import dedupe

    monkeypatch.setattr(dedupe, "DATA_DIR", tmp_path)
    shapes = {"a": (20, 30, 60, 90), "a2": (20, 30, 60, 90), "b": (10, 10, 90, 40)}
    items = []
    for name, box in shapes.items():
        image = Image.new("L", (100, 100), 255)
        ImageDraw.Draw(image).rectangle(box, fill=0)
        image.save(tmp_path / f"{name}.png")
        items.append({"id": name, "group": f"g:{name}", "image": f"{name}.png"})
    # 名前の短い group（元のほう）を残す
    assert dedupe.find_duplicates(items) == {"a2": "a"}


def test_r2_labels_become_export_format():
    import fetch_labels_r2

    raters = {"k1": "さとう", "k2": "すずき", "k3": "いない人"}
    files = {"k1": {"rater": "さとう", "labels": {"a": {"label": "kawaii", "ms": 900, "at": "2026-11-28T10:00:02+00:00"}}},
             "k2": {"rater": "すずき", "labels": {"b": {"label": "teinei", "ms": 500, "at": "2026-11-28T10:00:01+00:00"}}},
             "k3": None}
    out = fetch_labels_r2.to_export("v1", raters, files)
    assert out["label_set"] == "v1"
    assert [(r["item_id"], r["rater"], r["label"]) for r in out["labels"]] == [("b", "すずき", "teinei"), ("a", "さとう", "kawaii")]


def test_r2_keys_from_api_token(monkeypatch):
    import hashlib

    import fetch_labels_r2

    monkeypatch.setattr(fetch_labels_r2, "_cloudflare_api",
                        lambda path, token: {"result": {"id": "abc123", "status": "active"}})
    keys = fetch_labels_r2.keys_from_token("secret-token")
    assert keys == {"R2_ACCESS_KEY_ID": "abc123",
                    "R2_SECRET_ACCESS_KEY": hashlib.sha256(b"secret-token").hexdigest()}


def test_strong_thresholds_take_top_share_per_class():
    from ito_ml import thresholds

    rng = np.random.default_rng(0)
    probs = rng.dirichlet([1, 1, 1, 1], size=4000)
    found, stats = thresholds.strong_thresholds(probs, ["a", "b", "c", "d"], quantile=0.97, min_count=20)
    assert set(found) == {"a", "b", "c", "d"}
    assert 0.02 < stats["strong_rate"] < 0.04  # 3% 前後がレア
    # 件数が足りない印象は決めない。前の境目は残る
    few, _ = thresholds.strong_thresholds(probs[:30], ["a", "b", "c", "d"], min_count=20)
    assert few == {}
    meta = thresholds.merge({"strong_thresholds": {"a": 0.5, "b": 0.6}}, {"a": 0.7}, {"n": 1}, 0.97, "test")
    assert meta["strong_thresholds"] == {"a": 0.7, "b": 0.6} and meta["strong_history"][-1]["source"] == "test"


def test_recalibrate_from_judgments(tmp_path, monkeypatch):
    import json as _json

    import recalibrate_from_judgments as tool

    meta = {"classes": ["kawaii", "kakkoii"], "backbone": "resnet18", "created_at": "2026-11-29T00:00:00",
            "strong_thresholds": {"kawaii": 0.9, "kakkoii": 0.9}, "strong_quantile": 0.9}
    meta_path = tmp_path / "impression.json"
    meta_path.write_text(_json.dumps(meta), encoding="utf-8")
    folder = tmp_path / "judgments"
    folder.mkdir()
    rng = np.random.default_rng(1)
    for i in range(100):
        p = float(rng.uniform(0.5, 0.8))
        probs = {"kawaii": p, "kakkoii": 1 - p}
        model = "resnet18@2026-11-29T00:00:00" if i < 90 else "old@model"  # 10 件は前のモデル
        rec = {"impression": {"source": "model", "probs": probs, "model": model, "strong": False}}
        (folder / f"{i}.json").write_text(_json.dumps(rec), encoding="utf-8")
    (folder / "x.json").write_text(_json.dumps({"impression": {"source": "algorithm", "probs": None}}))
    monkeypatch.setattr(sys, "argv", ["tool", "--model", str(meta_path), "--local", str(folder)])
    tool.main()
    out = _json.loads(meta_path.read_text(encoding="utf-8"))
    assert 0.5 < out["strong_thresholds"]["kawaii"] < 0.8          # 本番の確率から決め直した
    assert out["strong_thresholds"]["kakkoii"] == 0.9              # kakkoii と答えた記録は無い → 前のまま
    assert out["strong_calibration"]["n"] == 90                    # 前のモデルの記録は使わない
    assert "judgments" in out["strong_history"][-1]["source"]
