from pathlib import Path

import pytest


CORPUS_DIR = Path(__file__).parents[2] / "prototype/v1e/corpus_data"
RESOURCES_DIR = Path(__file__).parents[2] / "resources"


@pytest.fixture
def corpus_path():
    def resolve(name: str) -> str:
        path = CORPUS_DIR / name
        assert path.exists(), f"missing generated corpus: {path}"
        return str(path)

    return resolve


@pytest.fixture
def real_docx_paths() -> list[Path]:
    matches = sorted(RESOURCES_DIR.glob("*.docx"))
    assert len(matches) == 2, "V1-E expects exactly two real DOCX samples"
    return matches
