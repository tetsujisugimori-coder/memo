"""Serve a verified synthetic trial on loopback in a dedicated Edge profile."""
from argparse import ArgumentParser
from hashlib import file_digest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from secrets import token_hex, compare_digest
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen
import json
import os
from runpy import run_path
import socket
import stat
import subprocess

ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
RUNTIME = ROOT / "trial-runtime"
PROFILE = RUNTIME / "edge-profile-bo-bz"
FOLDER = RUNTIME / "ntfs-test-folder"
RUN = RUNTIME / "server-instance.json"
PREFIX = "/__memo_daily_trial__/"
PORT = 48723
ORIGIN = f"http://127.0.0.1:{PORT}"
SPEC = "windows-daily-bo-bz-v1"
REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


def check_path(path, kind):
    info = path.lstat()
    if not kind(info.st_mode) or getattr(info, "st_file_attributes", 0) & REPARSE:
        raise OSError(f"Invalid trial path or reparse point: {path.name}")
    return info


def verify_distribution():
    path = ROOT / "manifest.json"
    check_path(path, stat.S_ISREG)
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if manifest["testSpec"] != SPEC or manifest["origin"] != ORIGIN:
        raise ValueError("Use the complete BO-BZ trial ZIP.")
    check_path(APP, stat.S_ISDIR)
    entries = {}
    for directory, children, files in os.walk(ROOT, followlinks=False):
        parent = Path(directory)
        if parent == ROOT:
            children[:] = [name for name in children if name not in {"trial-runtime", "trial-evidence", "__pycache__"}]
        for child in children:
            check_path(parent / child, stat.S_ISDIR)
        for name in files:
            item = parent / name
            if item == path:
                continue
            entries[item.relative_to(ROOT).as_posix()] = item
    if "app/index.html" not in entries or entries.keys() != manifest["files"].keys():
        raise ValueError("Trial distribution files differ from the manifest. Extract a fresh copy.")
    for name, item in entries.items():
        info = check_path(item, stat.S_ISREG)
        expected = manifest["files"][name]
        with item.open("rb") as stream:
            digest = file_digest(stream, "sha256").hexdigest()
        if info.st_size != expected["bytes"] or digest != expected["sha256"]:
            raise ValueError(f"Trial file differs from manifest: {name}")
    return manifest


def ensure_directory(path):
    path.mkdir(exist_ok=True)
    check_path(path, stat.S_ISDIR)


class TrialHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def json_reply(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def local_host(self):
        return self.headers.get("Host") == f"127.0.0.1:{PORT}"

    def do_GET(self):
        parsed = urlsplit(self.path)
        if not self.local_host() or not parsed.path.startswith(PREFIX):
            self.send_error(404)
            return
        name = unquote(parsed.path[len(PREFIX):]) or "index.html"
        if name == "kit-folder.json":
            self.json_reply(200, {"token": self.server.folder_token})
            return
        if name == "kit-version.json":
            self.json_reply(200, self.server.identity)
            return
        target = (APP / name).resolve()
        if not target.is_relative_to(APP) or not target.is_file():
            self.send_error(404)
            return
        # Always use the verified canonical path when handing off to the static server.
        self.path = "/" + quote(target.relative_to(APP).as_posix())
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)

    def do_POST(self):
        if not self.local_host():
            self.send_error(404)
            return
        if self.path == PREFIX + "stop" and compare_digest(
            self.headers.get("X-Memo-Nexus-Stop", ""), self.server.stop_token
        ):
            self.json_reply(200, {"stopping": True})
            self.server.shutdown()
            return
        origin = self.headers.get("Origin")
        same_origin = origin == ORIGIN or (origin is None and self.headers.get("Sec-Fetch-Site") == "same-origin")
        if (not same_origin or self.headers.get("X-Memo-Nexus-Trial") != "observe"
                or not self.path.startswith(PREFIX + "observations/")):
            self.send_error(403)
            return
        action = self.path.removeprefix(PREFIX + "observations/")
        try:
            inventory = self.server.inventory
            if action in inventory["STAGES"]:
                inventory["capture"](action, "BO-BZ operator observation")
            elif action == "compare":
                inventory["compare"]()
            else:
                self.send_error(404)
                return
        except (OSError, ValueError, KeyError) as error:
            self.json_reply(409, {"ok": False, "message": str(error)})
            return
        self.json_reply(200, {"ok": True, "action": action})


def stop_trial():
    check_path(RUNTIME, stat.S_ISDIR)
    check_path(RUN, stat.S_ISREG)
    token = json.loads(RUN.read_text(encoding="utf-8"))["token"]
    request = Request(ORIGIN + PREFIX + "stop", method="POST", headers={"X-Memo-Nexus-Stop": token})
    with urlopen(request, timeout=5) as response:
        if not json.load(response).get("stopping"):
            raise ValueError("The local trial server did not confirm stop.")


def folder_marker():
    marker = FOLDER / "MEMO-NEXUS-BO-BZ-TRIAL.txt"
    if not marker.exists():
        if any(FOLDER.iterdir()):
            raise ValueError("The dedicated trial folder contains files but has no trial marker.")
        with marker.open("x", encoding="ascii") as stream:
            stream.write(token_hex(32))
    info = check_path(marker, stat.S_ISREG)
    token = marker.read_text(encoding="ascii")
    if info.st_size != 64 or any(char not in "0123456789abcdef" for char in token):
        raise ValueError("Invalid trial folder marker.")
    return token


def main():
    parser = ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--serve-only", action="store_true")
    mode.add_argument("--offline-restart", action="store_true")
    mode.add_argument("--rescue", action="store_true")
    mode.add_argument("--stop", action="store_true")
    options = parser.parse_args()
    try:
        if options.stop:
            stop_trial()
            return
        manifest = verify_distribution()
        for path in (RUNTIME, PROFILE, FOLDER):
            ensure_directory(path)
        roots = [os.environ.get(key) for key in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
        edge = next((item for root in roots if root and
            (item := Path(root) / "Microsoft/Edge/Application/msedge.exe").is_file()), None)
        if not options.serve_only and edge is None:
            raise ValueError("Installed Microsoft Edge not found.")

        def launch(page):
            subprocess.Popen([str(edge), f"--user-data-dir={PROFILE}", "--no-first-run", "--new-window",
                              ORIGIN + PREFIX + page])

        if options.offline_restart:
            with socket.socket() as probe:
                probe.settimeout(1)
                if probe.connect_ex(("127.0.0.1", PORT)) == 0:
                    raise ValueError("Stop the BO-BZ trial server before offline restart.")
            launch("")
            return
        handler = lambda *args: TrialHandler(*args, directory=str(APP))
        with ThreadingHTTPServer(("127.0.0.1", PORT), handler) as server:
            server.inventory = run_path(str(ROOT / "trial-inventory.py"))
            server.stop_token = token_hex(32)
            server.folder_token = folder_marker()
            server.identity = {key: manifest[key] for key in ("head", "tree", "parent", "testSpec", "origin")}
            if RUN.exists():
                check_path(RUN, stat.S_ISREG)
            temporary = RUNTIME / ("instance-" + server.stop_token + ".tmp")
            with temporary.open("x", encoding="utf-8") as stream:
                json.dump({"token": server.stop_token}, stream)
            temporary.replace(RUN)
            try:
                print(f"Memo-Nexus BO-BZ synthetic trial: {ORIGIN}{PREFIX}\n"
                      f"HEAD {manifest['head']}\nTree {manifest['tree']}\n"
                      f"Trial folder: {FOLDER}\nClose the trial Edge before STOP.", flush=True)
                if not options.serve_only:
                    launch("backup-workspace/trial-rescue.html" if options.rescue else "trial-control.html")
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                RUN.unlink(missing_ok=True)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
