"""Check the distributable source boundary and Git checkout on Windows."""
import json
import re
import shutil
import subprocess
import sys
from zipfile import ZipFile

import pytest
from pypdf import PdfReader

from export_build_source import ROOT, export


def test_build_source_checkout(tmp_path):
    source = tmp_path / "checkout"
    with ZipFile(export(tmp_path)) as archive:
        names = set(archive.namelist())
        assert not any(name.startswith(("resources/", "il_env/", "app/node_modules/", "app/artifacts/", "app/build/")) for name in names)
        assert {"LICENSE", "THIRD_PARTY_NOTICES.md", "README.md", ".gitignore", ".gitattributes", ".dockerignore", "compose.yaml", "app/Dockerfile"} <= names
        for command in json.loads(archive.read("app/package.json"))["scripts"].values():
            for target in re.findall(r"scripts/[\w-]+\.mjs|tests/[\w-]+\.test\.ts", command):
                assert "app/" + target in names
        samples = {name: archive.read(name) for name in names if name.endswith((".pdf", ".docx"))}
        assert samples
        assert all(name.startswith(("prototype/v1d/corpus_data/", "prototype/v1e/corpus_data/")) for name in samples)
        archive.extractall(source)

    generated = tmp_path / "generated"
    for version in ("v1d", "v1e"):
        generator = generated / "prototype" / version / "corpus.py"
        generator.parent.mkdir(parents=True)
        shutil.copyfile(source / generator.relative_to(generated), generator)
        subprocess.run([sys.executable, str(generator)], check=True)
    assert {p.relative_to(generated).as_posix(): p.read_bytes()
            for p in generated.glob("prototype/*/corpus_data/*")} == samples

    def git(*args):
        subprocess.run(["git", "-c", "core.autocrlf=true", *args], cwd=source, check=True, capture_output=True)

    git("init", "-q")
    git("check-ignore", "-q", "resources/local-book.docx")
    git("add", "--", ".gitattributes", *samples)
    git("checkout-index", "--all", "--prefix=roundtrip/")
    for name, expected in samples.items():
        restored = source / "roundtrip" / name
        assert restored.read_bytes() == expected
        if restored.suffix == ".pdf":
            assert len(PdfReader(restored, strict=True).pages) > 0


@pytest.mark.parametrize("name", ["prototype/v1d/corpus_data/unlisted.pdf",
                                  "prototype/v1e/corpus_data/structure_truth.docx"])
def test_unexpected_index_fixture_blocks_export(tmp_path, monkeypatch, name):
    index = tmp_path / "test.index"
    original = subprocess.check_output(["git", "rev-parse", "--git-path", "index"], cwd=ROOT, text=True).strip()
    shutil.copyfile(ROOT / original, index)
    monkeypatch.setenv("GIT_INDEX_FILE", str(index))
    other = subprocess.check_output(["git", "rev-parse", ":app/package.json"], cwd=ROOT, text=True).strip()
    subprocess.run(["git", "update-index", "--add", "--cacheinfo", f"100644,{other},{name}"], cwd=ROOT, check=True)
    output = tmp_path / "artifacts"
    with pytest.raises(ValueError, match="Synthetic fixture"):
        export(output)
    assert not output.exists()
