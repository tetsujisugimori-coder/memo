"""Start a loopback-only app and a dedicated Edge profile on Windows."""
from argparse import ArgumentParser
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import json
import os
import socket
import stat
import subprocess


ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
PREFIX = "/__memo_daily_trial__/"
PORT = 48722
SPEC = "windows-daily-bc-bn-v1"


class TrialHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        parsed = urlsplit(self.path)
        if not parsed.path.startswith(PREFIX):
            self.send_error(404)
            return
        name = unquote(parsed.path[len(PREFIX):]) or "index.html"
        target = (APP / name).resolve()
        if not target.is_relative_to(APP) or not target.is_file():
            self.send_error(404)
            return
        self.path = parsed.path[len(PREFIX) - 1:] or "/index.html"
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)


def check_trial_path(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise OSError(f"Trial directory cannot be a file, link or junction: {path.name}")


def verify_distribution():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    if manifest["testSpec"] != SPEC or manifest["origin"] != f"http://127.0.0.1:{PORT}":
        raise ValueError("Use the complete BC-BN trial ZIP.")
    check_trial_path(APP)
    expected = {name for name in manifest["files"] if name.startswith("app/")}
    actual = {path.relative_to(ROOT).as_posix() for path in APP.rglob("*") if path.is_file()}
    if "app/index.html" not in expected or expected != actual:
        raise ValueError("Trial app files do not match the manifest. Extract a fresh copy.")
    for name in sorted(expected):
        path = ROOT / name
        for directory in path.parents:
            if directory == ROOT:
                break
            check_trial_path(directory)
        info = path.lstat()
        record = manifest["files"][name]
        if (not stat.S_ISREG(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or info.st_size != record["bytes"] or sha256(path.read_bytes()).hexdigest() != record["sha256"]):
            raise ValueError(f"Trial app file does not match the manifest: {name}")
    return manifest["head"], manifest["tree"]


def main():
    parser = ArgumentParser()
    parser.add_argument("--serve-only", action="store_true")
    parser.add_argument("--offline-restart", action="store_true")
    parser.add_argument("--rescue", action="store_true")
    options = parser.parse_args()
    if options.serve_only and (options.offline_restart or options.rescue):
        parser.error("--serve-only cannot be combined with --offline-restart or --rescue.")
    try:
        head, tree = verify_distribution()
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    roots = [os.environ.get(key) for key in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    edge = next((p for root in roots if root and
                 (p := Path(root) / "Microsoft/Edge/Application/msedge.exe").is_file()), None)
    if not options.serve_only and edge is None:
        parser.error("Installed Microsoft Edge not found.")
    profile = ROOT / "trial-runtime" / "edge-profile-bc-bn"
    folder = ROOT / "trial-runtime" / "ntfs-test-folder"
    url = "http://127.0.0.1:" + str(PORT) + PREFIX

    def launch():
        for path in (profile.parent, profile, folder):
            check_trial_path(path)
        profile.mkdir(parents=True, exist_ok=True)
        folder.mkdir(parents=True, exist_ok=True)
        page = url + "backup-workspace/trial-rescue.html" if options.rescue else url
        subprocess.Popen([str(edge), f"--user-data-dir={profile}", "--no-first-run", "--new-window", page])

    if options.offline_restart:
        if options.rescue:
            parser.error("Start the local server for emergency rescue: use --rescue without --offline-restart.")
        # The app server remains stopped so the test origin requires its prepared cache.
        with socket.socket() as probe:
            probe.settimeout(1)
            if probe.connect_ex(("127.0.0.1", PORT)) == 0:
                parser.error("Stop the trial server using this port before an offline restart.")
        launch()
        return
    handler = lambda *args: TrialHandler(*args, directory=str(APP))
    with ThreadingHTTPServer(("127.0.0.1", PORT), handler) as server:
        print(f"Memo-Nexus BC-BN synthetic trial: {url}\nHEAD {head}\nTree {tree}\n"
              f"Trial folder: {folder}\nPress Ctrl+C to stop the local server.", flush=True)
        if not options.serve_only:
            launch()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
