"""Start a loopback-only app and a dedicated Edge profile on Windows."""
from argparse import ArgumentParser
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
import json
import mimetypes
import os
import socket
import stat
import subprocess
from threading import Event, Thread

from protected_bundle import ORIGIN, PREFIX, check_plain_file, checksum, load_release, read_asset


ROOT = Path(__file__).resolve().parent
APP = ROOT / "app"
PORT = 48721
PROTECTED_PORT = urlsplit(ORIGIN).port
PROFILE_RECEIPT = "profile-release.sha256"
PROTECTED_RUNTIME = "sr23-protected-runtime"
RELEASE_PATH = "__memo_verified_release__"
RESPONSE_WRITE_SIZE = 32 * 1024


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


class ProtectedHandler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        # Requests may include draft-identifying query parameters.
        pass

    def do_GET(self):
        if self.headers.get_all("Host") != [urlsplit(ORIGIN).netloc]:
            self.send_error(421)
            return
        parsed = urlsplit(self.path)
        if parsed.fragment or (parsed.netloc or parsed.scheme) and (
            parsed.scheme != "http" or parsed.netloc != urlsplit(ORIGIN).netloc
        ):
            self.send_error(421)
            return
        if not parsed.path.startswith(PREFIX):
            self.send_error(404)
            return
        name = unquote(parsed.path[len(PREFIX):]) or "index.html"
        if name == RELEASE_PATH:
            view = {key: value for key, value in self.server.release.items() if key != "files"}
            view["receiptSha256"] = self.server.identity
            self.reply(json.dumps(view).encode("utf-8"), "application/json")
            return
        expected = self.server.release["files"].get(name)
        if expected is None:
            self.send_error(404)
            return
        try:
            contents = read_asset(APP, name)
            if checksum(contents) != expected:
                raise ValueError("Asset hash changed.")
        except (OSError, ValueError):
            self.send_error(503, "The fixed release asset failed verification.")
            return
        suffix = Path(name).suffix
        mime = {".js": "text/javascript", ".mjs": "text/javascript"}.get(suffix)
        self.reply(contents, mime or mimetypes.guess_type(name)[0] or "application/octet-stream")

    def do_HEAD(self):
        self.send_error(405)

    def reply(self, contents, mime):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(contents)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            view = memoryview(contents)
            for offset in range(0, len(view), RESPONSE_WRITE_SIZE):
                self.wfile.write(view[offset:offset + RESPONSE_WRITE_SIZE])
        except (BrokenPipeError, ConnectionResetError):
            pass


def request_exclusive(socket_handle):
    if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
        socket_handle.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)


class ProtectedServer(ThreadingHTTPServer):
    allow_reuse_address = False
    allow_reuse_port = False

    def server_bind(self):
        request_exclusive(self.socket)
        super().server_bind()


def check_trial_path(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISDIR(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise OSError(f"Trial directory cannot be a file, link or junction: {path.name}")


def verify_protected_bundle():
    return load_release(ROOT)


def prepare_profile(identity, offline):
    runtime = ROOT / PROTECTED_RUNTIME
    profile = runtime / "edge-profile"
    receipt = runtime / PROFILE_RECEIPT
    for path in (runtime, profile):
        check_trial_path(path)
    if receipt.exists():
        check_plain_file(receipt)
        if receipt.read_text(encoding="ascii").strip() != identity or not profile.is_dir():
            raise ValueError("The dedicated profile belongs to another bundle or is missing. Keep the trial data.")
    else:
        if offline or profile.exists():
            raise ValueError("The dedicated profile has no verified startup record. Keep the trial data.")
        profile.mkdir(parents=True)
        with receipt.open("x", encoding="ascii", newline="\n") as output:
            output.write(identity + "\n")
            output.flush()
            os.fsync(output.fileno())
    return profile


def protected_browser(edge, identity, offline, page=""):
    profile = prepare_profile(identity, offline)
    command = [
        str(edge), f"--user-data-dir={profile}", "--no-first-run",
        "--disable-background-networking", "--disable-background-mode", "--disable-sync", "--no-default-browser-check",
        "--disable-features=msImplicitSignin,msSingleSignOnOSForPrimaryAccount,msEdgeAccountConsistency",
        f"--proxy-server={ORIGIN}", "--proxy-bypass-list=<-loopback>",
        f"--app={ORIGIN}{PREFIX}{page}",
    ]
    try:
        browser = subprocess.Popen(command)
    except OSError as error:
        code = getattr(error, "winerror", None) or error.errno
        raise ValueError(f"The dedicated Edge process could not be created (code {code}).") from error
    print("Dedicated Edge process started. Confirm that the trial editor is ready in the window.", flush=True)
    return browser


def wait_for_window(browser):
    while True:
        try:
            result = browser.wait()
            if result:
                raise ValueError(f"Dedicated Edge exited with status {result} (0x{result & 0xffffffff:08X}).")
            return
        except KeyboardInterrupt:
            print("Close the dedicated Edge trial window first.", flush=True)


def run_protected(options, edge):
    release, identity = verify_protected_bundle()
    address = ("127.0.0.1", PROTECTED_PORT)
    if options.offline_restart:
        # Retain the exclusive port without accepting connections. A stale
        # publisher cannot occupy the origin while the offline window runs.
        with socket.socket() as reserved:
            request_exclusive(reserved)
            reserved.bind(address)
            print(f"Offline reservation held at {ORIGIN}. No listener is running.", flush=True)
            if options.serve_only:
                try:
                    Event().wait()
                except KeyboardInterrupt:
                    return
            else:
                wait_for_window(protected_browser(edge, identity, True))
        return
    with ProtectedServer(address, ProtectedHandler) as server:
        server.release = release
        server.identity = identity
        print(f"Protected synthetic trial: {ORIGIN}{PREFIX}\nGit {release['commit']}\n"
              f"Tree {release['tree']}\nRelease receipt SHA-256 {identity}", flush=True)
        if options.serve_only:
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
        else:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                wait_for_window(protected_browser(edge, identity, False, options.page))
            finally:
                server.shutdown()
                thread.join()


def main():
    parser = ArgumentParser()
    parser.add_argument("--serve-only", action="store_true")
    parser.add_argument("--offline-restart", action="store_true")
    parser.add_argument("--protected-origin", action="store_true", help="Serve the protected candidate on its reserved origin and profile.")
    entries = parser.add_mutually_exclusive_group()
    entries.add_argument("--migration", dest="page", action="store_const", const="backup-workspace/cycle17-migration.html",
                         help="Open the synthetic migration lab without starting the editor.")
    entries.add_argument("--rescue", dest="page", action="store_const", const="backup-workspace/trial-rescue.html",
                         help="Open the protected recovery reader without starting the editor.")
    parser.set_defaults(page="")
    options = parser.parse_args()
    if options.page and (not options.protected_origin or options.offline_restart or options.serve_only):
        parser.error("The migration and rescue windows require an online protected GUI launch.")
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
            run_protected(options, edge)
        except (OSError, ValueError, KeyError) as error:
            parser.error(f"Cannot start the protected candidate: {error}")
        return
    port = PORT
    runtime = ROOT / "trial-runtime"
    profile = runtime / "edge-profile"
    folder = runtime / "ntfs-test-folder"
    url = f"http://127.0.0.1:{port}{PREFIX}"

    def launch():
        for path in (runtime, profile):
            check_trial_path(path)
        profile.mkdir(parents=True, exist_ok=True)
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
        print(f"Memo-Nexus daily use trial: {url}\nTrial folder: {folder}\nPress Ctrl+C to stop the local server.", flush=True)
        if not options.serve_only:
            launch()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
