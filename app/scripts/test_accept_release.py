"""Exercise release rotation in a disposable library of local packages."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import accept_release as release


class RotationTests(unittest.TestCase):
    def test_failed_acceptance_preserves_five_and_retry_retires_only_oldest(self):
        with tempfile.TemporaryDirectory() as folder:
            app = Path(folder).resolve(strict=True) / "app"
            art = app / "artifacts"
            records = art / "releases"
            records.mkdir(parents=True)
            with patch.multiple(release, APP=app, ART=art, RELEASES=records,
                                INDEX=records / "accepted.json", POINTER=art / "latest-package.json"):
                index = {}
                for number in range(31, 36):
                    package = art / f"s7-20261205-rc{number}-win32-x64"
                    package.mkdir()
                    (package / "IchLese.exe").write_bytes(str(number).encode())
                    index[str(number)] = {"directory": package.relative_to(app).as_posix(),
                                          "fingerprint": release.fingerprint(release.manifest(package))}
                release.save(release.INDEX, index)
                run = "2026-12-05T22-01-00-000Z"
                stage = art / run / "IchLese-win32-x64"
                stage.mkdir(parents=True)
                (stage / "IchLese.exe").write_bytes(b"new build")
                release.save(release.POINTER, {"run": run, "path": str(stage)})
                with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 1, stdout="")):
                    with self.assertRaises(subprocess.CalledProcessError):
                        release.accept(36)
                self.assertEqual(release.read(release.INDEX), index)
                oldest = app / index["31"]["directory"]
                self.assertTrue(oldest.is_dir())

                def desktop(args, **kwargs):
                    evidence = records / "RC36/checks" / Path(args[1]).stem / "run-test"
                    evidence.mkdir(parents=True)
                    (evidence / "results.json").write_text("{}")
                    (evidence / "completion.json").write_text(json.dumps({"status": "passed"}))
                    return subprocess.CompletedProcess(args, 0, stdout=f"RC_EVIDENCE={evidence}\n")

                with patch.object(subprocess, "run", side_effect=desktop) as verify:
                    release.accept(36)
                    release.accept(36)
                    self.assertEqual(verify.call_count, len(release.CHECKS))
                self.assertFalse(oldest.exists())
                self.assertFalse(stage.parent.exists())
                self.assertEqual(set(release.read(release.INDEX)), {"32", "33", "34", "35", "36"})
                self.assertTrue((records / "RC36/acceptance.json").is_file())

    def test_retirement_refuses_unexpected_paths(self):
        with self.assertRaises(ValueError):
            release.release_path(20, "artifacts/../renderer")


if __name__ == "__main__":
    unittest.main()
