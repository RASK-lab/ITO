"""リリース後に、本番の判定の記録から「とても強い印象」の境目（レアのくつしたの閾値）を決め直す。

本番の確定のたびに、R2 の judgments/<id>.json に印象の確率（impression.probs）が残る
（back/src/drawings.py）。アプリで書かれた手書きそのものの確率なので、学習データ（フォント・
くずし字）で決めた境目より、本番に合った境目になる。モデルを学習し直す必要はない。

使い方（リポジトリの直下で。R2 の鍵は ml/r2.env。fetch_labels_r2.py と同じ）:
  python ml/tools/recalibrate_from_judgments.py --dry-run        # 決め直した値を見るだけ
  python ml/tools/recalibrate_from_judgments.py                  # back/src/resources/models/impression.json に書く
  python ml/tools/recalibrate_from_judgments.py --quantile 0.95  # レアを上位 5% にする
  python ml/tools/recalibrate_from_judgments.py --local back/data/objects/judgments   # 手元の記録で試す
書いたあとは、コミットしてデプロイすると本番に効く（バックエンドは起動時に境目を読む）。

- いま置いてあるモデル（impression.json の backbone と created_at）で判定した記録だけを使う
  （モデルが変わると確率の出かたも変わるため）。--any-model で全部を使う。
- その印象と答えた記録が --min-count 件より少ない印象は、前の境目のまま。
- 読んだ記録は ml/data/judgments/ に写しておき、次からは新しい記録だけを読む（R2 の中身は変えない）。
- 決め直した経過は impression.json の strong_history に残る。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML))
sys.path.insert(0, str(ML / "tools"))

from ito_ml import thresholds  # noqa: E402
from ito_ml.manifest import DATA_DIR  # noqa: E402

DEFAULT_MODEL_META = ML.parent / "back" / "src" / "resources" / "models" / "impression.json"
CACHE = DATA_DIR / "judgments"
PREFIX = "judgments/"


def model_name(meta: dict) -> str:
    """back/src/judge/impression/model.py の ImpressionModel.name と同じ"""
    return f"{meta.get('backbone', '?')}@{meta.get('created_at', '?')}"


def fetch_from_r2() -> list[dict]:
    """R2 の judgments/ を読む（読んだものは CACHE に写し、次からは新しいものだけ読む）"""
    import boto3

    from fetch_labels_r2 import read_settings

    settings = read_settings()
    s3 = boto3.client("s3", endpoint_url=settings["R2_ENDPOINT"], region_name="auto",
                      aws_access_key_id=settings["R2_ACCESS_KEY_ID"],
                      aws_secret_access_key=settings["R2_SECRET_ACCESS_KEY"])
    CACHE.mkdir(parents=True, exist_ok=True)
    new = 0
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=settings["R2_BUCKET"], Prefix=PREFIX):
        for obj in page.get("Contents", []):
            name = obj["Key"][len(PREFIX):]
            if "/" in name or not name.endswith(".json") or (CACHE / name).exists():
                continue
            body = s3.get_object(Bucket=settings["R2_BUCKET"], Key=obj["Key"])["Body"].read()
            (CACHE / name).write_bytes(body)
            new += 1
    print(f"R2 から新しい記録 {new} 件を読んだ（写し: {CACHE}）")
    return read_local(CACHE)


def read_local(folder: Path) -> list[dict]:
    records = []
    for path in sorted(Path(folder).glob("*.json")):
        try:
            records.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            print(f"読めなかった: {path}")
    return records


def probs_of(records: list[dict], classes: list[str], name: str | None) -> tuple[np.ndarray, list[dict]]:
    """モデルで判定した記録の確率（N×クラス数）と、その記録"""
    rows, used = [], []
    for r in records:
        imp = r.get("impression") or {}
        probs = imp.get("probs")
        if imp.get("source") != "model" or not probs or (name and imp.get("model") != name):
            continue
        if not all(c in probs for c in classes):
            continue
        rows.append([float(probs[c]) for c in classes])
        used.append(r)
    return np.array(rows, dtype=np.float64).reshape(-1, len(classes)), used


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL_META, help="モデルの .json（書き換える）")
    parser.add_argument("--local", type=Path, help="R2 ではなく、手元のフォルダの judgments/*.json を使う")
    parser.add_argument("--quantile", type=float, default=None, help="上位何割をレアにするか（省略すると今の値）")
    parser.add_argument("--min-count", type=int, default=thresholds.MIN_COUNT)
    parser.add_argument("--any-model", action="store_true", help="ほかのモデルで判定した記録も使う")
    parser.add_argument("--dry-run", action="store_true", help="書かずに、決め直した値を見るだけ")
    args = parser.parse_args()

    meta = json.loads(args.model.read_text(encoding="utf-8"))
    classes = list(meta["classes"])
    quantile = args.quantile or float(meta.get("strong_quantile") or thresholds.QUANTILE)
    name = None if args.any_model else model_name(meta)
    records = read_local(args.local) if args.local else fetch_from_r2()
    probs, used = probs_of(records, classes, name)
    print(f"記録 {len(records)} 件のうち、このモデル（{name or 'すべて'}）で判定した {len(used)} 件を使う")
    if not len(used):
        print("使える記録がありません。境目は変えません")
        return
    old = meta.get("strong_thresholds") or {}
    observed = sum(bool((r.get("impression") or {}).get("strong")) for r in used) / len(used)
    found, stats = thresholds.strong_thresholds(probs, classes, quantile, args.min_count)
    print(f"いまの境目: {old}（本番でレアになった割合 {100 * observed:.1f}%）")
    print(f"印象ごとの件数: {stats['predicted']}")
    print(f"決め直した境目（上位 {100 * (1 - quantile):.1f}%）: {found}"
          f"（この境目なら {100 * stats['strong_rate']:.1f}% がレア）")
    skipped = [c for c in classes if c not in found]
    if skipped:
        print(f"件数が {args.min_count} 件に足りず、前のままの印象: {skipped}")
    if args.dry_run:
        print("--dry-run なので書いていません")
        return
    meta = thresholds.merge(meta, found, stats, quantile, source=f"judgments（本番の記録 {len(used)} 件）")
    args.model.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"→ {args.model}（コミットしてデプロイすると本番に効く）")


if __name__ == "__main__":
    main()
