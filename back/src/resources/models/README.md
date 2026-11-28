# 印象の分類モデル

ここに、学習したモデルを次の名前で置く（back/src/judge/README.md の「印象のモデルを差し替える」）。

| ファイル | 中身 |
|---|---|
| `impression.onnx` | モデル（ml/tools/train.py fit が書き出した `model.onnx`） |
| `impression.json` | クラス・前処理の版・「とても強い印象」の境目など（同じく `model.json`） |

無いときは、印象をアルゴリズムで決めて動く。
