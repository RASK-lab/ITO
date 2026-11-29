#!/usr/bin/env bash
# 本番の R2 と D1 から、書かれた「と」のデータを消す。
#   bash infra/scripts/db_reset.sh                # 通常の確定（drawings、cards、judgments）だけ
#   bash infra/scripts/db_reset.sh --collect      # 学習データ集め（collect_samples）も消す
#   bash infra/scripts/db_reset.sh --thresholds   # とても強い印象の境目の一覧（impression/）も消す
#                                                 # （消すと、境目は impression.json の値から数え直しになる）
# オプションは並べて付けられる（例: --collect --thresholds）。
# 消す順番は R2 → D1（R2 のキーは D1 から読むため）。R2 は元に戻せない。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR/infra/cloudflare"

DB=ito-db
BUCKET=ito-drawing
MODEL_META="$ROOT_DIR/back/src/resources/models/impression.json"
WITH_COLLECT=false
WITH_THRESHOLDS=false
for arg in "$@"; do
  case "$arg" in
    --collect) WITH_COLLECT=true ;;
    --thresholds) WITH_THRESHOLDS=true ;;
    *) echo "知らないオプションです: $arg" >&2; exit 2 ;;
  esac
done

d1() { npx wrangler d1 execute "$DB" --remote "$@"; }

delete_r2_keys() {
  # 標準入力のキーを、8 個ずつ同時に R2 から消す（無いキーも成功になる）
  local keys
  keys=$(cat)
  [ -z "$keys" ] && { echo "R2 から 0 個消しました"; return; }
  printf '%s\n' "$keys" | xargs -P 8 -I{} npx wrangler r2 object delete "$BUCKET/{}" --remote >/dev/null
  echo "R2 から $(printf '%s\n' "$keys" | wc -l) 個消しました"
}

# いまのモデルの境目の一覧のキー（back/src/judge/impression/adaptive.py の _key と同じ作り方）
thresholds_key() {
  python3 - "$MODEL_META" <<'PY'
import hashlib, json, sys
meta = json.load(open(sys.argv[1], encoding="utf-8"))
name = f"{meta.get('backbone', '?')}@{meta.get('created_at', '?')}"
print(f"impression/thresholds-{hashlib.sha1(name.encode()).hexdigest()[:16]}.json")
PY
}

echo "=== 今の件数 ==="
d1 --command "select (select count(*) from drawings) as drawings, (select count(*) from collect_samples) as collect"

echo
echo "消すもの: drawings（drawings/、cards/、judgments/）"
$WITH_COLLECT && echo "          collect_samples（collect/）"
$WITH_THRESHOLDS && echo "          とても強い印象の境目（$(thresholds_key)）"
read -r -p "本番のデータを消します。よろしければ yes と入力してください: " answer
[[ "$answer" == "yes" ]] || { echo "やめました"; exit 1; }

echo "=== drawings: R2 ==="
d1 --json --command "select image_1024_key, image_256_key, strokes_key, 'cards/' || id || '.jpg' as card_key, 'judgments/' || id || '.json' as judgment_key from drawings" \
  | grep -o -E '"(drawings|cards|judgments)/[^"]*"' | tr -d '"' | delete_r2_keys
echo "=== drawings: D1 ==="
d1 --command "DELETE FROM drawings"

if $WITH_COLLECT; then
  echo "=== collect_samples: R2 ==="
  d1 --json --command "select image_1024_key, image_256_key from collect_samples" \
    | grep -o '"collect/[^"]*"' | tr -d '"' | delete_r2_keys
  echo "=== collect_samples: D1 ==="
  d1 --command "DELETE FROM collect_samples"
fi

if $WITH_THRESHOLDS; then
  echo "=== 境目の一覧: R2 ==="
  thresholds_key | delete_r2_keys
  echo "動いているコンテナは境目を覚えたままなので、眠るまで（5 分）待つか、デプロイし直すと消えた状態になります。"
fi

echo "=== リセット後の件数 ==="
d1 --command "select (select count(*) from drawings) as drawings, (select count(*) from collect_samples) as collect"
echo "D1 に記録のないファイルは残ることがあります。ダッシュボードの R2 で確かめてください。"
