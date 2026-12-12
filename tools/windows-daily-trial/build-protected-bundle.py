"""Build a protected Windows trial ZIP from one committed Git tree."""
from argparse import ArgumentParser
from io import BytesIO
import json
from pathlib import Path
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile

from protected_bundle import ASSET, RELEASE_FILE, release_payload


TOOLS = "tools/windows-daily-trial/"
LAUNCHER_FILES = ["launch-trial.py", "protected_bundle.py", "START-MEMO-PROTECTED.cmd",
                  "START-MEMO-WINDOWS-18.cmd", "PROTECTED-TRIAL.md"]
WEB_SUFFIXES = {".html", ".js", ".mjs", ".css", ".json", ".svg", ".png", ".gif", ".ico", ".webmanifest"}
WEB_FOLDERS = {"backup-workspace", "extensions"}


def git(repo, *args):
    safe = "safe.directory=" + repo.as_posix()
    return subprocess.check_output(["git", "-c", safe, "-C", str(repo), *args])


def deliverable(name):
    path = Path(name)
    if path.suffix not in WEB_SUFFIXES or not ASSET.fullmatch(name):
        return False
    if path.name.endswith((".test.js", ".e2e.js", ".spec.js", ".config.js", ".config.example.json")):
        return False
    return len(path.parts) == 1 or path.parts[0] in WEB_FOLDERS


def main():
    parser = ArgumentParser()
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--output", type=Path, required=True)
    options = parser.parse_args()
    root = options.repo.resolve(strict=True)
    commit = git(root, "rev-parse", "--verify", options.commit + "^{commit}").decode().strip()
    if commit != options.commit:
        parser.error("Provide the complete fixed commit identifier.")
    tree = git(root, "rev-parse", commit + "^{tree}").decode().strip()
    packed = BytesIO(git(root, "archive", "--format=zip", commit))
    with ZipFile(packed) as archived:
        web = {name: archived.read(name) for name in archived.namelist() if deliverable(name)}
        launchers = {name: archived.read(TOOLS + name) for name in LAUNCHER_FILES}
    data = release_payload(commit, tree, web)
    print(f"Commit {commit}\nTree {tree}\nVerified web files: {len(web)}")
    with ZipFile(options.output, "x", compression=ZIP_DEFLATED) as package:
        for name, contents in sorted(web.items()):
            package.writestr("app/" + name, contents)
        for name, contents in launchers.items():
            package.writestr(name, contents)
        package.writestr(RELEASE_FILE, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
