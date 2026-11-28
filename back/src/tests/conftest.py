"""テスト全体の共通の準備。"""

import pytest

from src import storage
from src.judge.impression import adaptive
from src.judge.llm import client as llm_client


@pytest.fixture(autouse=True)
def _isolated_storage(tmp_path, monkeypatch):
    # 置き場を一時フォルダにする（手元の back/data を汚さない。自動の境目の一覧もここに書かれる）
    monkeypatch.setattr(storage, "OBJECTS_DIR", tmp_path / "objects")
    # 手元の .env に Claude のキーがあっても、テストでは本物の Claude を呼ばない（費用がかかり、結果も揺れる）。
    # AI の文を試すテストは、llm_client.comment を差し替える
    monkeypatch.setattr(llm_client, "get_client", lambda: None)
    adaptive.reset()
    yield
    adaptive.reset()
