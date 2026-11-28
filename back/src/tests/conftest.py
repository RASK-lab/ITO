"""テスト全体の共通の準備。"""

import pytest

from src import storage
from src.judge.impression import adaptive


@pytest.fixture(autouse=True)
def _isolated_storage(tmp_path, monkeypatch):
    # 置き場を一時フォルダにする（手元の back/data を汚さない。自動の境目の一覧もここに書かれる）
    monkeypatch.setattr(storage, "OBJECTS_DIR", tmp_path / "objects")
    adaptive.reset()
    yield
    adaptive.reset()
