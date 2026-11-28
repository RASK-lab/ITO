"""画像の前処理。正本は back/src/judge/impression/preprocess.py（本番と必ず同じにするため）。

ここでは正本を読み込んで、そのまま使えるようにする。学習データ作りだけで使う関数
（フォントで描く render_font、線のデータから描く render_strokes）は、ここに置く。
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

_BACK = Path(__file__).resolve().parents[2] / "back"
if str(_BACK) not in sys.path:
    sys.path.insert(0, str(_BACK))

from src.judge.impression.preprocess import (  # noqa: E402,F401
    IMAGE_SIZE, INK_THRESHOLD, MARGIN, PREPROCESS_VERSION, ink_array, normalize,
)


def render_font(path: str, char: str = "と", size: int = 512, index: int = 0) -> Image.Image | None:
    """フォントで 1 文字を描く（白地に黒）。その字がフォントに無ければ None。

    index: .ttc（複数の書体が入ったファイル）の書体の番号
    """
    font = ImageFont.truetype(str(path), size, index=index)
    canvas = size * 2
    image = Image.new("L", (canvas, canvas), 255)
    ImageDraw.Draw(image).text((canvas // 2, canvas // 2), char, font=font, fill=0, anchor="mm")
    if np.asarray(image).min() == 255:
        return None
    # 字が無いフォントは、代わりの記号（□ など）を描く。私用領域の字と同じ形なら「無い」とみなす
    missing = Image.new("L", (canvas, canvas), 255)
    ImageDraw.Draw(missing).text((canvas // 2, canvas // 2), "\U000f0000", font=font, fill=0, anchor="mm")
    if np.array_equal(np.asarray(image), np.asarray(missing)):
        return None
    return image


def render_strokes(strokes: list[dict], canvas_size: float, width_ratio: float = 0.02,
                   image_size: int = 1024) -> Image.Image:
    """線のデータ（/api/drawings、/api/collect と同じ形）を、一定の太さで描く。

    いまのアプリの線（筆圧で太さが変わる）とは少し違う。アプリでブラシを選べるように
    なったら、本番と同じ描き方に合わせる。
    """
    scale = image_size / canvas_size
    width = max(1, int(round(image_size * width_ratio)))
    image = Image.new("L", (image_size, image_size), 255)
    draw = ImageDraw.Draw(image)
    for stroke in strokes:
        pts = [(p[0] * scale, p[1] * scale) for p in stroke["points"]]
        if len(pts) > 1:
            draw.line(pts, fill=0, width=width, joint="curve")
        r = width / 2
        for x, y in (pts[0], pts[-1]):
            draw.ellipse((x - r, y - r, x + r, y + r), fill=0)
    return image
