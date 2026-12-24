"""Accept a tested local Windows package and rotate only registered releases."""
import argparse
import hashlib
import json
import msvcrt
import os
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile
from contextlib import contextmanager
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
ART = APP / "artifacts"
RELEASES = ART / "releases"
INDEX = RELEASES / "accepted.json"
POINTER = ART / "latest-package.json"
RUN = r"\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z"
CHECKS = ("verify-ui-baseline", "verify-reader-layout", "verify-reader")
LEGACY = {
    13: "build/s7-rc13/app/artifacts/2026-12-01T10-45-33-787Z/IchLese-win32-x64",
    14: "build/s7-rc14/app/artifacts/2026-12-01T11-09-26-827Z/IchLese-win32-x64",
}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, data):
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as f:
            temp = Path(f.name)
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def check_path(path):
    if not path.is_relative_to(APP) or path.resolve() != path:
        raise ValueError(f"Unexpected or redirected path: {path}")


def digest(stream):
    return hashlib.file_digest(stream, "sha256").hexdigest()


def manifest(directory):
    check_path(directory)
    files = {}
    for parent, children, names in os.walk(directory, onerror=raise_error):
        for name in children + names:
            path = Path(parent, name)
            if path.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT or name == ".git":
                raise ValueError(f"Unexpected package content: {path}")
        for name in names:
            path = Path(parent, name)
            with path.open("rb") as f:
                files[path.relative_to(directory).as_posix()] = digest(f)
    if "IchLese.exe" not in files:
        raise ValueError(f"Missing Windows client: {directory}")
    return files


def raise_error(error):
    raise error


def fingerprint(files):
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def verify_archive(archive, files):
    check_path(archive)
    with zipfile.ZipFile(archive) as z:
        entries = [e for e in z.infolist() if not e.is_dir()]
        if len(entries) != len(files) or {e.filename for e in entries} != files.keys():
            raise ValueError("ZIP and package have different contents")
        for entry in entries:
            with z.open(entry) as f:
                if digest(f) != files[entry.filename]:
                    raise ValueError(f"ZIP differs at {entry.filename}")


def release_path(number, relative):
    if relative != LEGACY.get(number) and not re.fullmatch(
        rf"artifacts/s7-\d{{8}}-rc{number}-win32-x64", relative
    ):
        raise ValueError(f"Unexpected RC{number} directory: {relative}")
    path = APP / relative
    check_path(path)
    return path


def retire(index):
    """Keep five accepted versions. Renames make interrupted removals retryable."""
    while len(index) > 5:
        number = min(map(int, index))
        item = index[str(number)]
        directory = release_path(number, item["directory"])
        archive = ART / f"IchLese-RC{number}-Windows-x64.zip"
        check_path(archive)
        if directory.exists() and fingerprint(manifest(directory)) != item["fingerprint"]:
            raise ValueError(f"Retained RC{number} directory was modified; inspect it first")
        if archive.exists():
            with archive.open("rb") as f:
                if digest(f) != item.get("zipSHA256"):
                    raise ValueError(f"Unexpected RC{number} ZIP")
        for path, kind in [(directory, "directory"), (archive, "zip")]:
            trash = RELEASES / f".retiring-RC{number}-{kind}"
            check_path(trash)
            if path.exists():
                if trash.exists():
                    raise ValueError(f"Conflicting retirement paths for RC{number}")
                path.rename(trash)
            if trash.is_dir():
                shutil.rmtree(trash)
            else:
                trash.unlink(missing_ok=True)
        del index[str(number)]
        save(INDEX, index)
        print(f"Retired RC{number}; acceptance evidence retained", flush=True)


@contextmanager
def release_lock():
    check_path(RELEASES)
    RELEASES.mkdir(parents=True, exist_ok=True)
    lockfile = RELEASES / "accept.lock"
    check_path(lockfile)
    with lockfile.open("a+b") as lock:
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            yield
        finally:
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


def initial_index():
    """Import the five pre-registry deliveries from their existing acceptance records."""
    if any(RELEASES.glob("RC*/acceptance.json")):
        raise ValueError("Restore the accepted release index before rotating existing deliveries")
    index = {}
    for number, relative in {**LEGACY, 18: "artifacts/s7-20261201-rc18-win32-x64",
                             20: "artifacts/s7-20261202-rc20-win32-x64",
                             21: "artifacts/s7-20261202-rc21-win32-x64"}.items():
        directory = release_path(number, relative)
        if not directory.exists():
            continue
        files = manifest(directory)
        if number in LEGACY:
            folder = "local-import-20261201" if number == 13 else "import-budget-20261201"
            record = read(APP.parent / "docs/research" / folder / f"rc{number}-candidate.json")
            if files != record["files"]:
                raise ValueError(f"RC{number} differs from its original manifest")
        elif number == 18:
            record = read(ART / "rc18-local-validation/package-integrity.json")
            if len(files) != record["fileCount"] or files["IchLese.exe"] != record["exeSHA256"]:
                raise ValueError("RC18 fails its acceptance checks")
        else:
            folder = "pdf-structures-rc20" if number == 20 else "pdf-invariants-rc21"
            record = read(ART / folder / "integrity.json")
            if not record["verified"] or len(files) != record["files"]:
                raise ValueError(f"Incomplete RC{number}")
        item = {"directory": relative, "fingerprint": fingerprint(files)}
        archive = ART / f"IchLese-RC{number}-Windows-x64.zip"
        if archive.is_file():
            verify_archive(archive, files)
            with archive.open("rb") as f:
                item["zipSHA256"] = digest(f)
            expected = record.get("zipSHA256") or record.get("sha256")
            if expected and item["zipSHA256"] != expected:
                raise ValueError(f"RC{number} ZIP differs from acceptance record")
        index[str(number)] = item
    return index


def accept(number):
    index = read(INDEX) if INDEX.exists() else initial_index()
    highest = max(map(int, index), default=0)
    if number < highest:
        raise ValueError(f"RC{highest} is already accepted")
    pointer = read(POINTER)
    run = pointer["run"]
    if not re.fullmatch(RUN, run):
        raise ValueError("Invalid build run")
    source = Path(pointer["path"])
    directory = ART / f"s7-{run[:10].replace('-', '')}-rc{number}-win32-x64"
    staged = ART / run / "IchLese-win32-x64"
    if source not in (staged, directory):
        raise ValueError("Current package pointer does not match the requested release")
    files = manifest(source)
    release_path(number, directory.relative_to(APP).as_posix())
    stamp = fingerprint(files)
    archive = ART / f"IchLese-RC{number}-Windows-x64.zip"
    check_path(archive)
    if number == highest and stamp != index[str(number)]["fingerprint"]:
        raise ValueError("This accepted release has different contents")
    if directory.exists() and source != directory and manifest(directory) != files:
        raise ValueError("Different candidate already uses this release number")
    if archive.exists():
        verify_archive(archive, files)
    reports = []
    evidence = RELEASES / f"RC{number}"
    check_path(evidence)
    evidence.mkdir(exist_ok=True)
    receipt = evidence / "acceptance.json"
    if number == highest:
        if not directory.is_dir() or not archive.is_file() or not receipt.is_file():
            raise ValueError("Accepted release directory, evidence or ZIP is missing")
        record = read(receipt)
        with archive.open("rb") as stream:
            zip_hash = digest(stream)
        if (record["fingerprint"] != stamp or record["zipSHA256"] != zip_hash
                or index[str(number)].get("zipSHA256") != zip_hash):
            raise ValueError("Accepted release differs from its acceptance record")
        reports = record["reports"]
        if len(set(reports)) != len(CHECKS):
            raise ValueError("Incomplete desktop acceptance record")
        for relative in reports:
            report = evidence / relative
            check_path(report)
            if (not report.is_relative_to(evidence / "checks") or not report.is_file()
                    or read(report.parent / "completion.json")["status"] != "passed"):
                raise ValueError("Missing or incomplete desktop acceptance report")
    else:
        env = {**os.environ, "ICHLESE_EXECUTABLE": str(source / "IchLese.exe"), "ICHLESE_VERIFY_RC": f"RC{number}"}
        for script in CHECKS:
            result = subprocess.run(["node", f"scripts/{script}.mjs"], cwd=APP, env=env,
                                    stdout=subprocess.PIPE, text=True, encoding="utf-8")
            print(result.stdout, flush=True)
            result.check_returncode()
            paths = [Path(line.removeprefix("RC_EVIDENCE=")) for line in result.stdout.splitlines() if line.startswith("RC_EVIDENCE=")]
            if len(paths) != 1 or not paths[0].is_relative_to(evidence / "checks"):
                raise ValueError(f"Missing evidence for {script}")
            report = paths[0] / "results.json"
            if not report.is_file() or read(paths[0] / "completion.json")["status"] != "passed":
                raise ValueError(f"Incomplete evidence for {script}")
            reports.append(report.relative_to(evidence).as_posix())
        if manifest(source) != files:
            raise ValueError("Candidate changed during desktop acceptance")
        if not archive.exists():
            with tempfile.TemporaryDirectory(dir=ART) as temp:
                new_zip = Path(temp) / archive.name
                with zipfile.ZipFile(new_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                    for name in sorted(files):
                        z.write(source / name, name)
                verify_archive(new_zip, files)
                new_zip.rename(archive)
        if not directory.exists():
            with tempfile.TemporaryDirectory(dir=ART) as temp:
                copy = Path(temp) / "package"
                shutil.copytree(source, copy)
                if manifest(copy) != files:
                    raise ValueError("Package copy verification failed")
                copy.rename(directory)
        with archive.open("rb") as f:
            zip_hash = digest(f)
        item = {"directory": directory.relative_to(APP).as_posix(), "fingerprint": stamp, "zipSHA256": zip_hash}
        if read(POINTER) != pointer:
            raise ValueError("Current build changed during acceptance")
        save(receipt, {**item, "files": len(files), "reports": reports})
        index[str(number)] = item
        save(INDEX, index)
    if read(POINTER) != pointer:
        raise ValueError("Current build changed before finalizing the package pointer")
    save(POINTER, {**pointer, "path": str(directory)})
    if staged.is_dir() and manifest(staged) == files:
        shutil.rmtree(staged)
        if not any(staged.parent.iterdir()):
            staged.parent.rmdir()
    if staged.parent.is_dir() and not any(staged.parent.iterdir()):
        check_path(staged.parent)
        staged.parent.rmdir()
    retire(index)
    print(f"Accepted RC{number}; retained versions: {', '.join(sorted(index, key=int))}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rc", help="RC number, e.g. RC23")
    rc = parser.parse_args().rc
    if not re.fullmatch(r"RC[1-9]\d*", rc):
        parser.error("expected RC followed by a positive integer")
    with release_lock():
        accept(int(rc[2:]))
