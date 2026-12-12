"""Start a loopback-only app and a dedicated Edge profile on Windows."""
from argparse import ArgumentParser
from functools import partial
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
PORT = 48721
PROTECTED_PORT = 48722


class TrialHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.headers.get_all("Host") != [f"127.0.0.1:{self.server.server_port}"]:
            self.send_error(421)
            return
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


def verify_protected_bundle():
    marker = f'const protectedTrialOrigin = "http://127.0.0.1:{PROTECTED_PORT}";'
    if marker not in (APP / "daily-trial-context.js").read_text(encoding="utf-8"):
        raise ValueError("The bundle does not support this protected origin.")
    manifest = (APP / "offline-shell-manifest.js").read_text(encoding="utf-8")
    files = json.loads(manifest.split("self.MEMO_OFFLINE_SHELL = ", 1)[1].strip().removesuffix(";"))["files"]
    required = {"index.html", "app.js", "daily-trial-context.js", "note-conflict-store.js"}
    if not required.issubset({urlsplit(url).path for url in files}):
        raise ValueError("Protected application resources are missing from the manifest.")
    for url, expected in files.items():
        file = (APP / urlsplit(url).path).resolve()
        if not file.is_relative_to(APP) or sha256(file.read_bytes()).hexdigest() != expected:
            raise ValueError("Unpack the complete verified protected bundle.")


def main():
    parser = ArgumentParser()
    parser.add_argument("--serve-only", action="store_true")
    parser.add_argument("--offline-restart", action="store_true")
    parser.add_argument("--protected-origin", action="store_true", help="Serve the protected candidate on its reserved origin and profile.")
    options = parser.parse_args()
    if not (APP / "index.html").is_file():
        parser.error("Unpack the complete trial ZIP first.")
    roots = [os.environ.get(key) for key in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    edge = next((p for root in roots if root and
                 (p := Path(root) / "Microsoft/Edge/Application/msedge.exe").is_file()), None)
    if not options.serve_only and edge is None:
        parser.error("Installed Microsoft Edge not found.")
    protected = options.protected_origin
    if protected:
        try:
            verify_protected_bundle()
        except (OSError, ValueError, IndexError, KeyError) as error:
            parser.error(f"Cannot start the protected candidate: {error}")
    port = PROTECTED_PORT if protected else PORT
    runtime = ROOT / ("mr11-protected-runtime" if protected else "trial-runtime")
    profile = runtime / "edge-profile"
    folder = runtime / "ntfs-test-folder"
    url = f"http://127.0.0.1:{port}{PREFIX}"

    def launch():
        for path in (runtime, profile):
            check_trial_path(path)
        profile.mkdir(parents=True, exist_ok=True)
        if not protected:
            check_trial_path(folder)
            folder.mkdir(parents=True, exist_ok=True)
        subprocess.Popen([str(edge), f"--user-data-dir={profile}", "--no-first-run", "--new-window", url])

    if options.offline_restart:
        # The app server remains stopped so the test origin requires its prepared cache.
        with socket.socket() as probe:
            probe.settimeout(1)
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                parser.error("Stop the trial server using this port before an offline restart.")
        launch()
        return
    handler = partial(TrialHandler, directory=str(APP))
    with ThreadingHTTPServer(("127.0.0.1", port), handler) as server:
        folder_message = "External folder access is disabled." if protected else f"Trial folder: {folder}"
        print(f"Memo-Nexus daily use trial: {url}\n{folder_message}\nPress Ctrl+C to stop the local server.", flush=True)
        if not options.serve_only:
            launch()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
