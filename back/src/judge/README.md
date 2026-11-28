# 分析（back/src/judge）

書かれたひらがなの「と」から、くつした（60 種のどれか）と、利用者へのメッセージを決める部分です。
画面からは `POST /api/drawings`（確定）の中で呼ばれます。

## 決め方（2026-11-29 から）

| | 何で決めるか |
|---|---|
| 綺麗さ（5 段階） | **アルゴリズムだけ**。お手本（KanjiVG）との照合の点数を、みんなの平均・ばらつきでそろえた品質点 |
| 印象（4 種: 可愛い・かっこいい・丁寧・個性的） | **画像から、分類モデル**（`impression/`。ml/ で学習した ResNet18 の ONNX）。モデルが無いときはアルゴリズムの軸から 4 種のどれか |
| くつした | 特別な書き方ならレア（幻・激レア）。そうでなければ **綺麗さ 5 × 印象 4 の 20 マス** のくつした |
| メッセージ | **AI（Claude）**。書いた「と」とくつしたを見て 2〜3 文。使えないときはテンプレートの文 |

前の版（ブランチ 001）との違い: AI は判定（印象・美しさ）に使わず、メッセージだけを書く。印象は 10 種の
アルゴリズムの軸ではなく、画像の分類モデルの 4 種。特別な書き方に「とても強い印象」を足した。

### フロントエンド

- **呼ぶ API は変わりません。** `POST /api/drawings` の応答の `sock`（くつした）と `message`（メッセージ）を出すだけです。
- 応答まで、AI ありで **3〜11 秒**、AI なしで 1 秒以内。AI に使う時間は合計 11 秒まで（`front/src/api/drawings.ts` の打ち切り 15 秒より短い）。
- `message` は 2〜3 文（100〜150 字ほど）。改行は入りません。
- 綺麗さや印象（分析の途中の値）は返しません。利用者に見せない方針です。

### インフラ

コンテナに渡す環境変数です（全体は `settings.py` の先頭）。どれも無くても起動はします。

| 環境変数 | 本番での値 | 無いとき |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude の API キー（**秘密の値**。Worker の secret からコンテナに渡す。`infra/cloudflare/worker.ts` の `envVars` に足す必要がある） | メッセージはテンプレートの文（くつしたは同じに決まる） |
| `SOCK_IMAGE_BASE_URL` | 公開しているサイトの URL | くつしたの画像を AI に見せず、説明文だけでメッセージを書く |
| `LLM_DAILY_LIMIT` | 1 日に Claude を呼ぶ回数の上限（既定 3000。1 回の確定で 1〜2 回） | 3000 |
| `DEV` | 本番では設定しない | 開発用の API（`/api/judge/*`、`/api/dev/*`）は 404 |

- コンテナから `api.anthropic.com` へ外に出られる必要があります。
- 依存（`back/requirements.txt`）に、`onnxruntime`、`numpy`、`scipy`、`anthropic` などが入ります。イメージが 100MB ほど大きくなります。
- 印象のモデル（`back/src/resources/models/impression.onnx`、約 45MB）はイメージに入ります。眠りから起きて最初の判定は、読み込みの分だけ 1〜2 秒遅くなります。
- 費用の目安: Haiku 5.5 で 1 回の確定あたり約 0.1〜0.2 円（メッセージだけ）。

## 入口（ほかのコードから呼ぶとき）

```python
from src.judge.service import judge_sync          # async でない関数から（/api/drawings はこれ）
from src.judge.service import judge                # async の関数から（await judge(...)）
from src.judge.service import judge_without_ai     # AI を使わない（速く、無料）

result = judge_sync(strokes, (1024, 1024), image)  # image: 書いた「と」の画像（PIL）。無ければ線から描く
result.sock_id    # "REGAL-07"（back/src/resources/socks.json の id）
result.comment    # 利用者へのメッセージ
result.degraded   # AI を使えなかったとき True
result.record()   # 記録に残す判定の中身（/api/drawings が judgments/<id>.json に置く）
```

## 流れ

```
線のデータ ＋ 画像
 → 解析エンジン（AI なし、0.3 秒ほど）                       engine.analyze
     誤タップ（とても短い線）を除く                             analysis/strokes.py
     「と」か（形の近い ト・こ・し・て と比べる）               engine.py、refs/
     お手本（KanjiVG）との照合 7 項目 → 綺麗さ 5 段階           geometry/、engine.quality_score
     特徴量 20 個、印象の 5 軸（モデルが無いときの印象と、balanced に使う）   analysis/
 → 印象の分類モデル（AI なし、0.1 秒ほど）                   impression/model.py
     画像を学習と同じ形に整える（impression/preprocess.py。学習側 ml/ と共通の正本）
     4 種の確率。いちばん高い確率が境目（strong_thresholds）以上なら「とても強い印象」
 → くつしたを決める                                           engine.decide、analysis/rare.py、catalog.py
     特別な書き方（上から優先）に当てはまればレア、無ければ 綺麗さ × 印象 のマス
 → AI のメッセージ（Claude）                                  service.py、llm/
```

- 綺麗さ（品質点）＝ お手本との一致度を「みんなの平均とばらつき」で揃えたもの（平均 50）。境界はおよそ 10% / 20% / 40% / 20% / 10% に分かれる位置（`engine.py` の `QUALITY_BOUNDS`）。
- メッセージに「選ばれた」「判定」などの仕組みの言葉が入ったら、1 回だけ書き直させる。それでも入っていたらテンプレートの文（`comments.py`）。
- **メッセージは、分類モデルの印象（可愛い・かっこいい・丁寧・個性的）に必ず触れる**（印象がくつしたを決めたとき＝通常のマスと、
  とても強い印象のレア）。AI にそう指示し、書いた文に印象の言葉（`llm/prompts.py` の `IMPRESSION_WORDS`）が無ければ 1 回だけ書き直させ、
  それでも無ければテンプレートの文（印象の言葉が必ず入る）。アルゴリズムだけで決まるレア（一筆書き・書き順が逆など）は印象を見ていないので、
  AI に印象を渡さず、触れなくてよい。

### くつしたのマス（綺麗さ × 印象）

台帳（`back/src/resources/socks.json`）の通常の 50 足は「印象 10 種 × 綺麗さ 5」に 1 足ずつ。分類モデルが出す
4 種の列だけを使う（残りの 6 種の列は、ふだんは出ない）。

| 印象 | 綺麗さ 1 → 5 |
|---|---|
| 可愛い `kawaii` | WORN-09 → DAILY-03 → CRAFT-07 → REGAL-06 → REGAL-07 |
| かっこいい `kakkoii` | DAILY-04 → DAILY-06 → REGAL-05 → REGAL-01 → REGAL-02 |
| 丁寧 `teinei` | WORN-03 → DAILY-05 → REGAL-04 → REGAL-03 → HEIR-07 |
| 個性的 `koseiteki` | WORN-02 → DAILY-08 → HEIR-02 → APEX-04 → HEIR-05 |

### 特別な書き方（レア）

上から優先。`special` は `analysis/rare.py`、くつしたは台帳の `classification.special`（幻 RARE-01〜10）。

| 書き方 | 条件 | くつした |
|---|---|---|
| `not_to` | 「と」と読めない: お手本の「と」との一致が 25 点未満、または形の近い字（ト・こ・し・て）のほうが 20 点以上近い（`engine.py` の `IS_TO_MIN_GEOMETRY`、`NOT_TO_MARGIN`） | RARE-01 |
| `one_stroke` | 一筆で書いた | RARE-02 |
| `reversed_order` | 書き順が逆 | RARE-03 |
| `many_taps` | 誤タップ・継ぎ足しが 3 つ以上 | RARE-04 |
| `masterpiece` | 品質点 95 以上（台帳では `marketplace`） | RARE-05 |
| `very_fast` | 0.5 秒未満 | RARE-06 |
| `very_slow` | 60 秒以上 | RARE-07 |
| `very_small` | 字がキャンバスの 5% 未満 | RARE-08 |
| `very_large` | 字がキャンバスの 95% 以上 | RARE-09 |
| `strong_impression` | **印象の確率が、その印象の境目以上**（その印象の上位 3%。下の「とても強い印象の境目」） | 台帳に `special: strong_<印象>`（例: strong_kawaii）の靴下があればそれ。無ければ 可愛い APEX-02、かっこいい APEX-01、丁寧 APEX-05、個性的 APEX-04（ふだん出ない列の激レア） |
| `balanced` | どの印象の軸にも偏らない | RARE-10 |

しきい値は、台帳のくつしたの説明（「0.5秒未満」「60秒以上」「5%にも満たない」）に合わせた。

## とても強い印象の境目（レアの閾値）

境目は「どのくらいの頻度でレアを出すか」を決める設定値（正解のラベルは無い）。印象ごとに、その印象と
答えた画像の「いちばん高い確率」の上位 3% に入る値にする。

**本番では、判定のたびに自動で更新する**（`impression/adaptive.py`）。

1. 判定のたびに、その確率を印象ごとの「最近の確率の一覧」に足す（この判定の境目は、足す前の一覧で決める）
2. 一覧から上位 3% の値を計算し直し、次の判定からの境目にする
3. 一覧はオブジェクト置き場（R2）の `impression/thresholds-<モデルの印>.json`。眠って起きたら読み直す

| 安全策 | 初期値（環境変数） |
|---|---|
| 印象ごとの判定が少ないうちは、`impression.json` の値（リリース前に val ＋ test で決めた値）を使う | 50 件（`STRONG_MIN_COUNT`） |
| 最近の判定だけで計算する | 2,000 件（`STRONG_WINDOW`） |
| `impression.json` の値から、この幅より下げない（上げるのは自由。レアが減るだけなので） | 0.15（`STRONG_MAX_SHIFT`） |
| 上位何割をレアにするか | 0.97 ＝ 3%（`STRONG_QUANTILE`） |
| いま置いてあるモデルの判定だけを数える（差し替えたら一覧は最初から） | — |
| 自動の更新を止める（`impression.json` の値のまま） | `STRONG_AUTO=0` |

- そのとき使った境目と出どころ（`threshold`、`threshold_source`: `prior` か `adaptive`、`threshold_n`）は、
  判定の記録（`judgments/<id>.json` の `impression`）に残る。「なぜレアになったか」を後から追える。
- 同じ字でも、いつ書いたかでレアになるかが変わる（「最近の人たちの中で上位 3%」という相対的な基準）。
- 置き場に読み書きできなくても、判定は止めない。

`impression.json` の値（自動の更新の出発点で、動かせる範囲の中心）は、次で決める。いまの値は、val ＋ test で決めた値に **＋0.15**（手書きでは確率が高めに出て、確認ページの 28 件で 36% がとても強い印象になったため。経過は `strong_history`）。

| いつ | 何の確率で決めるか | コマンド |
|---|---|---|
| リリース前 | 学習に使っていない画像（val ＋ test） | `train.py fit` の最後、または `train.py calibrate <model.onnx>` |
| リリース後（必要なら） | 本番の判定の記録（`judgments/`） | `python ml/tools/recalibrate_from_judgments.py`（書き換えてデプロイ。動かせる範囲の中心を本番に合わせ直したいとき） |

## 印象のモデルを差し替える

1. 学習用の PC で `python ml/tools/train.py fit ...`（「とても強い印象」の境目も val ＋ test で決めて `model.json` に書く。前に作ったモデルなら `train.py calibrate <model.onnx>`）
2. できた `model.onnx` と `model.json` を、`back/src/resources/models/impression.onnx` と `impression.json` に置く（名前をそろえる）
3. `python -m pytest src/tests` のあと、コミットしてデプロイ

モデルが無い・読めない・前処理の版が違うときは、アルゴリズムの印象で動き続ける（ログに 1 回だけ出る）。

## API（分析だけを試す。保存はしない。`DEV=1` のときだけ）

| メソッド | パス | 内容 |
|---|---|---|
| POST | `/api/judge/full` | 分析（AI あり）。AI の費用がかかるので本番では 404 |
| POST | `/api/judge/geometry` | 分析（AI なし）。本番では 404 |
| GET | `/api/socks` | くつした 60 種の台帳（いつでも使える） |
| GET | `/api/refs/to` | 「と」のお手本の点の並び（いつでも使える） |
| GET | `/api/dev/playground` | 手書きで分析を試す確認ページ |
| POST | `/api/dev/samples` | 調整用のサンプルを保存 |

送る内容は `/api/drawings` の `canvas` と `strokes` だけ。返る内容は `{sock_id, comment, degraded, debug}`。

## 調整

「みんなの平均とばらつき」（`analysis/population.json`）は、いまは分析の担当がマウスで書いた 12 件から作った仮のものです。チーム全員の字（できればデモで使う機器）で作り直してください。

1. `DEV=1` で起動する。確定（`/api/drawings`）や確認ページで書くたびに、`back/src/eval_data/requests/` に判定データが残る（Git には入らない）
2. 偏りを見る: `python -m src.judge.tools.diagnose`
3. 平均を作り直す: `python -m src.judge.tools.build_population`（保存したデータを、いまのプログラムで計算し直して作る）

ほかに変えられるところ: 軸の重み `analysis/axes.py`、特別な書き方のしきい値 `analysis/rare.py`、綺麗さの境界 `engine.py`、AI への指示 `llm/prompts.py`、とても強い印象のくつした `catalog.py` の `STRONG_IMPRESSION_SOCKS`。

本番の判定の中身は R2 の `judgments/<id>.json` に残る（[docs/data.md](../../../docs/data.md#判定の中身)）。実際の手書きでの綺麗さ・印象・特別な書き方の出かたを見て、しきい値を調整する。

## 開発者用の確認ページ（本番と同じ判定を、この PC で全部試す）

フロントの `http://localhost:5173/#dev`（`front/src/pages/DevPage.tsx`。`npm run dev` のときだけ。本番のビルドには入らない）。

- 本番と同じ書く枠と同じ確定（`POST /api/drawings`）を使う。印象のモデル（ResNet18）、Claude のメッセージ、
  とても強い印象の境目の自動更新、判定の記録まで、本番と同じ処理が動く。
- 結果のくつしたとメッセージに加えて、判定の中身（綺麗さ、印象 4 種の確率と境目、特別な書き方の各条件、
  AI を使えたか、時間、特徴量）を出す（`GET /api/dev/judgments/<id>`）。「本番の結果の画面で見る」で、利用者が見る画面も確かめられる。
- 上には、分析の状態（モデルを読めたか、Claude のキー、今日の回数、印象ごとのいまの境目と件数）を出す（`GET /api/dev/status`）。

起動（Windows、リポジトリの直下で。バックエンドとフロントの窓が開き、ブラウザで確認ページが開く）:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev-judge.ps1
```

手で起動するとき: `back/` で `DEV=1 .venv/Scripts/python -m uvicorn src.main:app --port 8000`、`front/` で
`ITO_API_TARGET=http://localhost:8000 npm run dev`（PowerShell は `$env:DEV="1"` などで先に設定する）。

本番との違い: 保存先（R2 → `back/data/objects/`、D1 → `back/data/ito.sqlite3`）と CPU の速さ（本番は vCPU 1/4）だけ。
Claude のキー（`.env` の `ANTHROPIC_API_KEY`）が無いと、メッセージはテンプレートの文になる。Claude を呼ぶたびに費用がかかる（1 回 0.1〜0.3 円ほど）。

## 開発（`back/` で）

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt   # macOS/Linux は .venv/bin/python
.venv/Scripts/python -m pytest src/tests
DEV=1 .venv/Scripts/python -m uvicorn src.main:app --port 8000   # 確認ページ: http://localhost:8000/api/dev/playground
```

- `.env`（リポジトリ直下か `back/`）の `ANTHROPIC_API_KEY` を読む。
- リポジトリから動かすと、くつしたの画像を `data/socks/original/` から読んで AI に見せる。

Docker の場合: `docker compose exec backend pip install pytest httpx` のあと `docker compose exec backend python -m pytest src/tests`。

## お手本データ

`refs/*.json` は KanjiVG（CC BY-SA 3.0）から `python -m src.judge.tools.build_refs` で作ったもの。「と」と、「と」ではない判定に使う形の近い字（ト・こ・し・て）。
