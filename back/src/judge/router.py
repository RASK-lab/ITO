"""分析を単体で確かめるための API（/api/judge/*、/api/socks、/api/refs/to、/api/dev/*）。

画面（フロント）は、ふだん POST /api/drawings だけを呼ぶ。分析はその中から
service.judge_sync() で呼ばれる（back/src/drawings.py の make_result）。
ここにある API は、分析だけを試したいとき・保存せずに結果だけ欲しいときに使う。

| メソッド | パス | 内容 |
|---|---|---|
| POST | /api/judge/full | 分析（AI あり）。保存はしない（DEV=1 のときだけ。AI の費用がかかるため） |
| POST | /api/judge/geometry | 分析（AI なし。速く無料）。保存はしない（DEV=1 のときだけ） |
| GET | /api/socks | くつしたの台帳（back/src/resources/socks.json の items） |
| GET | /api/refs/to | 「と」のお手本の点の並び |
| GET | /api/dev/playground | 手書きで分析を試す確認ページ（DEV=1 のときだけ） |
| GET | /api/dev/status | 分析の状態（モデル、AI、印象ごとの境目）（DEV=1 のときだけ） |
| GET | /api/dev/judgments/{id} | 確定（/api/drawings）で残した判定の中身（DEV=1 のときだけ） |
| POST | /api/dev/samples | 調整用のサンプルを保存（DEV=1 のときだけ） |
| GET | /api/analysis/status | 分析ツール（フロントの #analysis）向けの状態。合言葉（X-Analysis-Passcode）が要る。本番でも使える |
| GET | /api/analysis/judgments/{id} | 分析ツール向けの判定の中身。合言葉が要る。本番でも使える |

分析ツールの合言葉: back/src/resources/analysis.json の passcode_sha256（合言葉の SHA-256）。
環境変数 ANALYSIS_PASSCODE があれば、そちらを使う。DEV=1 のときは合言葉なしで使える。
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import FileResponse, HTMLResponse

from . import catalog, service
from .refs import TARGET, raw_reference
from .schemas import JudgeRequest, JudgeResponse
from .settings import settings

router = APIRouter(prefix="/api", tags=["judge（分析）"])


def _require_dev() -> None:
    if not settings.dev:
        raise HTTPException(status_code=404, detail="Not Found")


def _canvas(req: JudgeRequest) -> tuple[float, float]:
    return (req.canvas.width, req.canvas.height)


def _response(result: service.JudgeResult) -> JudgeResponse:
    # 内部の評価（debug）は DEV=1 のときだけ返す（利用者に品質や印象を見せないため）
    return JudgeResponse(
        sock_id=result.sock_id, comment=result.comment, degraded=result.degraded,
        debug=result.debug if settings.dev else None,
    )


@router.post("/judge/full", response_model=JudgeResponse, response_model_exclude_none=True,
             summary="分析（AI あり）。保存はしない")
async def judge_full(req: JudgeRequest) -> JudgeResponse:
    """線のデータから、くつしたとコメントを返す。2〜7 秒かかる。

    画面からは、保存も一緒に行う POST /api/drawings を使う。
    """
    _require_dev()
    result = await service.judge(req.strokes, _canvas(req))
    service.save_for_tuning(req.model_dump(), result, source="judge/full")
    return _response(result)


@router.post("/judge/geometry", response_model=JudgeResponse, response_model_exclude_none=True,
             summary="分析（AI なし）。保存はしない")
def judge_geometry(req: JudgeRequest) -> JudgeResponse:
    """AI を使わずに、解析エンジンとテンプレートの文だけで返す（0.3 秒ほど。無料）。"""
    _require_dev()
    result = service.judge_without_ai(req.strokes, _canvas(req))
    service.save_for_tuning(req.model_dump(), result, source="judge/geometry")
    return _response(result)


@router.get("/socks", summary="くつしたの台帳")
def list_socks() -> list[dict]:
    """back/src/resources/socks.json の items をそのまま返す（id, name, image, classification など）。"""
    return [catalog.item(sid) for sid in catalog.all_ids()]


@router.get("/refs/to", summary="「と」のお手本の点の並び")
def get_reference() -> dict:
    """KanjiVG のお手本。座標は 0〜1、書き順どおり（糸のアニメーションなどで使える）。"""
    return raw_reference(TARGET)


# ---------- 開発用（DEV=1 のときだけ。本番では 404） ----------

@router.get("/dev/playground", response_class=HTMLResponse, include_in_schema=False)
def playground() -> str:
    """手書きで分析を試す確認ページ。内部の評価（品質・印象・特徴量）も表示する。"""
    _require_dev()
    return (Path(__file__).resolve().parent / "playground.html").read_text(encoding="utf-8")


def _status() -> dict:
    """モデル・AI・印象ごとの境目の、いまの状態（分析ツール・確認ページ向け）"""
    from .impression import adaptive
    from .impression.model import get_model
    from .llm import usage

    model = get_model()
    impression = {"loaded": model is not None, "path": str(settings.impression_model_path)}
    if model is not None:
        priors = {c: float(model.thresholds.get(c, settings.strong_impression_default)) for c in model.classes}
        impression |= {
            "name": model.name, "classes": model.classes, "priors": priors,
            "thresholds": adaptive.ADAPTIVE.snapshot(model.name, priors) if settings.strong_auto else None,
            "calibration": model.meta.get("strong_calibration"), "metrics": model.meta.get("metrics"),
        }
    return {
        "impression": impression,
        "strong": {"auto": settings.strong_auto, "quantile": settings.strong_quantile,
                   "min_count": settings.strong_min_count, "window": settings.strong_window,
                   "max_shift": settings.strong_max_shift},
        "llm": {"enabled": settings.llm_enabled, "model": settings.comment_model, "today": usage.count(),
                "daily_limit": settings.llm_daily_limit, "budget_s": settings.judge_ai_budget_s},
    }


def _judgment(drawing_id: str) -> dict:
    """確定（POST /api/drawings）で残した判定の中身（judgments/<id>.json）"""
    from src import storage

    if not re.fullmatch(r"[0-9a-f]{32}", drawing_id):
        raise HTTPException(status_code=404, detail="Not Found")
    data = storage.get_object(f"judgments/{drawing_id}.json")
    if data is None:
        raise HTTPException(status_code=404, detail="判定の中身がありません（分析が失敗したときは残りません）")
    return json.loads(data)


@router.get("/dev/status", include_in_schema=False)
def dev_status() -> dict:
    """開発用（DEV=1）: 分析の状態"""
    _require_dev()
    return _status()


@router.get("/dev/judgments/{drawing_id}", include_in_schema=False)
def dev_judgment(drawing_id: str) -> dict:
    """開発用（DEV=1）: 判定の中身"""
    _require_dev()
    return _judgment(drawing_id)


# ---------- 分析ツール（フロントの #analysis。合言葉があれば本番でも使える） ----------

_ANALYSIS_CONFIG = Path(__file__).resolve().parents[1] / "resources" / "analysis.json"


def _require_analysis(passcode: str | None) -> None:
    """合言葉を確かめる。DEV=1 のときは要らない。合言葉が決まっていなければ使えない（404）"""
    if settings.dev:
        return
    plain = os.environ.get("ANALYSIS_PASSCODE")
    if plain:
        expected = hashlib.sha256(plain.encode("utf-8")).hexdigest()
    else:
        try:
            expected = json.loads(_ANALYSIS_CONFIG.read_text(encoding="utf-8")).get("passcode_sha256")
        except (OSError, ValueError):
            expected = None
    if not expected:
        raise HTTPException(status_code=404, detail="Not Found")
    given = hashlib.sha256((passcode or "").encode("utf-8")).hexdigest()
    if not hmac.compare_digest(given, expected):
        raise HTTPException(status_code=401, detail="合言葉が違います")


@router.get("/analysis/status", include_in_schema=False)
def analysis_status(x_analysis_passcode: str | None = Header(None)) -> dict:
    """分析ツール: 分析の状態（合言葉が要る）"""
    _require_analysis(x_analysis_passcode)
    return _status()


@router.get("/analysis/judgments/{drawing_id}", include_in_schema=False)
def analysis_judgment(drawing_id: str, x_analysis_passcode: str | None = Header(None)) -> dict:
    """分析ツール: 判定の中身（合言葉が要る）"""
    _require_analysis(x_analysis_passcode)
    return _judgment(drawing_id)


@router.get("/dev/sock-image/{sock_id}", include_in_schema=False)
def dev_sock_image(sock_id: str) -> FileResponse:
    """確認ページ用のくつしたの画像（本番の画像は、フロントが /socks/*.webp で配る）。"""
    _require_dev()
    path = catalog.image_path(sock_id) if sock_id in catalog.all_ids() else None
    if path is None:
        raise HTTPException(status_code=404, detail="Not Found")
    return FileResponse(path)


@router.post("/dev/samples", summary="調整用のサンプルを保存（DEV=1 のときだけ）")
def save_sample(req: JudgeRequest, intended: str = "", quality: int | None = None, writer: str = "") -> dict:
    """intended: 書いたつもりの印象（koseiteki など）、quality: 人が付けた綺麗さ 1〜5、writer: 書いた人。"""
    _require_dev()
    result = service.judge_without_ai(req.strokes, _canvas(req))
    service.EVAL_DIR.mkdir(exist_ok=True)
    name = f"{datetime.now():%Y%m%d-%H%M%S-%f}.json"
    (service.EVAL_DIR / name).write_text(json.dumps({
        "intended": intended, "quality": quality, "writer": writer,
        "request": req.model_dump(), "analysis": result.debug,
    }, ensure_ascii=False, default=str), encoding="utf-8")
    return {"saved": name, "sock_id_without_ai": result.sock_id}
