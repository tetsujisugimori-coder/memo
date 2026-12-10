"""Start a loopback-only app and a dedicated Edge profile on Windows."""
from argparse import ArgumentParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import os
import socket
import stat
import subprocess


ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
PREFIX = "/__memo_daily_trial__/"
PORT = 48721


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


def main():
    parser = ArgumentParser()
    parser.add_argument("--serve-only", action="store_true")
    parser.add_argument("--offline-restart", action="store_true")
    options = parser.parse_args()
    if not (APP / "index.html").is_file():
        parser.error("Unpack the complete trial ZIP first.")
    roots = [os.environ.get(key) for key in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    edge = next((p for root in roots if root and
                 (p := Path(root) / "Microsoft/Edge/Application/msedge.exe").is_file()), None)
    if not options.serve_only and edge is None:
        parser.error("Installed Microsoft Edge not found.")
    profile = ROOT / "trial-runtime" / "edge-profile"
    folder = ROOT / "trial-runtime" / "ntfs-test-folder"
    url = "http://127.0.0.1:" + str(PORT) + PREFIX

    def launch():
        for path in (profile.parent, profile, folder):
            check_trial_path(path)
        profile.mkdir(parents=True, exist_ok=True)
        folder.mkdir(parents=True, exist_ok=True)
        subprocess.Popen([str(edge), f"--user-data-dir={profile}", "--no-first-run", "--new-window", url])

    if options.offline_restart:
        # The app server remains stopped so the test origin requires its prepared cache.
        with socket.socket() as probe:
            probe.settimeout(1)
            if probe.connect_ex(("127.0.0.1", PORT)) == 0:
                parser.error("Stop the trial server using this port before an offline restart.")
        launch()
        return
    handler = lambda *args: TrialHandler(*args, directory=str(APP))
    with ThreadingHTTPServer(("127.0.0.1", PORT), handler) as server:
        print(f"Memo-Nexus daily use trial: {url}\nTrial folder: {folder}\nPress Ctrl+C to stop the local server.", flush=True)
        if not options.serve_only:
            launch()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
