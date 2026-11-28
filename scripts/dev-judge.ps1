# 分析ツール（http://localhost:5173/#analysis）を、この PC で動かす（Windows。docker compose は使わない）。
#
# 使い方（リポジトリの直下で）:
#   powershell -ExecutionPolicy Bypass -File scripts\dev-judge.ps1
#
# バックエンド（DEV=1、ポート 8000）とフロント（npm run dev、ポート 5173）を、それぞれ別の窓で起動し、
# ブラウザで分析ツールを開く。止めるときは、2 つの窓を閉じる（または窓で Ctrl + C）。
#
# 前もって要るもの（初回だけ）:
#   back\.venv  … python -m venv back\.venv ; back\.venv\Scripts\python -m pip install -r back\requirements-dev.txt
#   front\node_modules … cd front ; npm install
#   Claude のメッセージを試すなら、リポジトリ直下か back\ の .env に ANTHROPIC_API_KEY=...（無ければテンプレートの文）
#   印象のモデル back\src\resources\models\impression.onnx（Git に入っている）
#
# 本番との違い: 保存先が R2 ではなく back\data\objects\（判定の中身・境目の一覧もここ）、台帳が D1 ではなく
# back\data\ito.sqlite3、CPU がこの PC（本番は vCPU 1/4 なので、推論はもっと遅い）。判定の処理は同じ。

$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root "back\.venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    Write-Host "back\.venv がありません。上の「前もって要るもの」を先にしてください。"
    exit 1
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    $env:Path += ";C:\Program Files\nodejs"
}

$back = "Set-Location '$root\back'; `$env:DEV = '1'; `$env:PYTHONIOENCODING = 'utf-8'; & '$python' -m uvicorn src.main:app --host 127.0.0.1 --port 8000"
$front = "Set-Location '$root\front'; `$env:ITO_API_TARGET = 'http://localhost:8000'; `$env:Path += ';C:\Program Files\nodejs'; npm run dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", $back
Start-Process powershell -ArgumentList "-NoExit", "-Command", $front

Write-Host "起動を待っています…"
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    try {
        Invoke-WebRequest -UseBasicParsing "http://localhost:5173/api/health" -TimeoutSec 2 | Out-Null
        Start-Process "http://localhost:5173/#analysis"
        Write-Host "開きました: http://localhost:5173/#analysis（DEV=1 なので合言葉は要りません）"
        exit 0
    } catch { }
}
Write-Host "60 秒待っても起動しませんでした。2 つの窓のエラーを確かめてください。"
exit 1
