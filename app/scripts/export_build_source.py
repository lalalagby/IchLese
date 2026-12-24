"""Export the Windows client build sources from the main working tree."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import shutil
import sys
from tempfile import TemporaryDirectory, mkdtemp
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[2]
BUILD_SCRIPTS = ("build", "copy-assets", "extract-splitter-style", "build-converter", "package")
COMMANDS = ("pretest", "test", "check", "build", "start", "package", "verify:container", "build:converter")


def git_files(*args):
    result = subprocess.check_output(["git", "ls-files", "-z", *args], cwd=ROOT)
    return [os.fsdecode(name) for name in result.split(b"\0") if name]


def synthetic_fixtures():
    with TemporaryDirectory() as temp:
        root = Path(temp)
        samples = {}
        for version in ("v1d", "v1e"):
            generator = Path("prototype") / version / "corpus.py"
            (root / generator.parent).mkdir(parents=True)
            shutil.copyfile(ROOT / generator, root / generator)
            subprocess.run([sys.executable, str(root / generator)], cwd=root, check=True, stdout=subprocess.DEVNULL)
            for item in (root / generator.parent / "corpus_data").iterdir():
                samples[item.relative_to(root).as_posix()] = item.read_bytes()
        tracked = git_files("--", "prototype/v1d/corpus_data/*.pdf", "prototype/v1e/corpus_data/*.docx")
        if set(tracked) != samples.keys():
            raise ValueError("Synthetic fixture names differ from the index")
        for name, data in samples.items():
            expected = subprocess.check_output(["git", "hash-object", "--stdin"], input=data, cwd=ROOT)
            indexed = subprocess.check_output(["git", "rev-parse", "--verify", ":" + name], cwd=ROOT)
            if expected != indexed:
                raise ValueError(f"Synthetic fixture differs from the index: {name}")
        checksums = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(samples.items()))
        if (ROOT / "prototype/synthetic-fixtures.sha256").read_text(encoding="ascii") != checksums:
            raise ValueError("Synthetic fixture checksums differ from the Docker build manifest")
        return samples


def export(artifacts=ROOT / "app/artifacts"):
    files = {
        "LICENSE", "THIRD_PARTY_NOTICES.md", ".gitattributes", ".gitignore", ".dockerignore", "compose.yaml",
        "app/.dockerignore", "app/.gitignore", "app/Dockerfile", "app/index.html",
        "app/package-lock.json", "app/tsconfig.json", "app/tsconfig.main.json",
        "app/vite.config.ts", "app/vitest.config.ts", "app/converter/requirements.txt",
        "prototype/v1d/corpus.py", "prototype/v1e/corpus.py", "prototype/v1g/corpus_manifest.json",
        "prototype/synthetic-fixtures.sha256",
        *(f"app/scripts/{name}.mjs" for name in BUILD_SCRIPTS),
    }
    # Include pending product source edits, but take assets and test inputs only from tracked paths.
    files.update(git_files("--cached", "--others", "--exclude-standard", "--",
        "app/main/*.ts", "app/main/*.cts", "app/main/*.sql", "app/shared/*.ts",
        "app/renderer/*.ts", "app/renderer/*.tsx", "app/renderer/*.css", "app/converter/*.py"))
    files.update(git_files("--", "app/tests/*.ts", "app/tests/*.mjs", "app/tests/*.py"))
    files.update(("app/public/mark.png", "app/tests/fixtures/s4-validator.json.gz"))
    fixtures = synthetic_fixtures()
    package = json.loads((ROOT / "app/package.json").read_text(encoding="utf-8"))
    package["scripts"] = {name: package["scripts"][name] for name in COMMANDS}

    artifacts.mkdir(exist_ok=True)
    folder = Path(mkdtemp(prefix="build-source-", dir=artifacts))
    pending = folder / "source.partial"
    with ZipFile(pending, "x", compression=ZIP_DEFLATED) as archive:
        for name in sorted(files | {"app/docs/build-source.md"}):
            path = ROOT / name
            if path.resolve(strict=True) != path or not path.is_file():
                raise ValueError(f"Expected a regular source file: {name}")
            archive.write(path, "README.md" if name == "app/docs/build-source.md" else name)
        for name, data in sorted(fixtures.items()):
            archive.writestr(name, data)
        archive.writestr("app/package.json", json.dumps(package, ensure_ascii=False, indent=2) + "\n")
    target = folder / "IchLese-build-source.zip"
    pending.rename(target)
    return target


if __name__ == "__main__":
    print(export())
