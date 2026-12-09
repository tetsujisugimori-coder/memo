"""Serve a packaged Memo-Nexus candidate on loopback and open a new Edge profile."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import subprocess
import sys
import tempfile


def main():
    if sys.platform != "win32":
        raise SystemExit("This launcher is for Windows Edge.")
    package = Path(__file__).resolve().parents[2]
    if not (package / "backup-workspace" / "index.html").is_file():
        raise SystemExit("Extract the whole trial package before launching.")
    installation_roots = [os.environ.get(name) for name in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    installations = [
        Path(folder) / "Microsoft" / "Edge" / "Application" / "msedge.exe"
        for folder in installation_roots if folder
    ]
    edge = next((location for location in installations if location.is_file()), None)
    if edge is None:
        raise SystemExit("Microsoft Edge was not found.")

    profile = Path(tempfile.mkdtemp(prefix="memo-nexus-recovery-trial-"))
    handler = partial(SimpleHTTPRequestHandler, directory=str(package))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/backup-workspace/index.html"
        print(f"Trial URL: {url}", flush=True)
        print(f"New trial profile: {profile}", flush=True)
        print("Close the trial Edge window, then press Ctrl+C here to stop the server.", flush=True)
        subprocess.Popen([str(edge), f"--user-data-dir={profile}", "--no-first-run", "--new-window", url])
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
