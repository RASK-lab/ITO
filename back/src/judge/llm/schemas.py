"""LLM の構造化出力スキーマ。"""

from __future__ import annotations

from pydantic import BaseModel


class SockComment(BaseModel):
    """利用者に見せるメッセージ。"""
    comment: str
