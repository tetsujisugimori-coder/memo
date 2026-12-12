"""Exercise the protected launcher with a newly extracted synthetic trial ZIP."""
from argparse import ArgumentParser
from datetime import datetime, timezone
import hashlib
import http.client
import json
from pathlib import Path, PurePosixPath
import platform
import runpy
import socket
import subprocess
import sys
import time
from zipfile import ZipFile


HOST = "127.0.0.1"
PORT = 48722
ROOT_PATH = "/__memo_daily_trial__/"


def call(root, *args):
    return [sys.executable, str(root / "launch-trial.py"), "--protected-origin", "--serve-only", *args]


def request(path, override_host=None):
    client = http.client.HTTPConnection(HOST, PORT, timeout=4)
    try:
        headers = {"Host": override_host} if override_host else {}
        client.request("GET", path, headers=headers)
        response = client.getresponse()
        body = b"".join(iter(lambda: response.read(8192), b""))
        return response.status, body
    finally:
        client.close()


def stop_owned(process):
    process.terminate()
    return process.communicate(timeout=5)


def main():
    parser = ArgumentParser()
    parser.add_argument("bundle", type=Path)
    parser.add_argument("evidence_dir", type=Path)
    args = parser.parse_args()
    directory = args.evidence_dir.resolve()
    directory.mkdir()
    root = directory / "synthetic-application"
    root.mkdir()
    with ZipFile(args.bundle) as bundle:
        if bundle.testzip() is not None:
            raise ValueError("Bundle CRC failed.")
        for member in bundle.infolist():
            entry = PurePosixPath(member.filename)
            if entry.is_absolute() or ".." in entry.parts or "\\" in member.filename or ":" in member.filename:
                raise ValueError("Unexpected bundle path.")
        bundle.extractall(root)
    receipt_path = root / "memo-protected-release.json"
    release = json.loads(receipt_path.read_bytes())
    cases = []
    report = {
        "spec": "SRL17-WIN-LAUNCH/1",
        "runId": directory.name,
        "started": datetime.now(timezone.utc).isoformat(),
        "python": platform.python_version(),
        "os": platform.platform(),
        "commit": release["commit"],
        "tree": release["tree"],
        "packageSha256": hashlib.sha256(args.bundle.read_bytes()).hexdigest(),
        "cases": cases,
    }

    def check(name, condition):
        cases.append({"id": name, "status": "PASS" if condition else "FAIL"})
        if not condition:
            raise AssertionError(name)

    try:
        sys.path.insert(0, str(root))
        try:
            prepare_profile = runpy.run_path(str(root / "launch-trial.py"))["prepare_profile"]
        finally:
            sys.path.pop(0)
        profile_case = directory / "profile-unit"
        profile_case.mkdir()
        prepare_profile.__globals__["ROOT"] = profile_case
        identity = hashlib.sha256(receipt_path.read_bytes()).hexdigest()
        try:
            prepare_profile(identity, True)
        except ValueError:
            check("fresh profile cannot start offline", not list(profile_case.iterdir()))
        else:
            check("fresh profile cannot start offline", False)
        profile = prepare_profile(identity, False)
        check("first profile is dedicated", profile.is_dir() and profile.is_relative_to(profile_case))
        check("matching profile can restart offline", prepare_profile(identity, True) == profile)
        try:
            prepare_profile("0" * 64, False)
        except ValueError:
            check("existing profile rejects another release", True)
        else:
            check("existing profile rejects another release", False)

        offline = subprocess.Popen(call(root, "--offline-restart"), stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE, text=True)
        try:
            line = offline.stdout.readline()
            check("offline reserves the port", "Offline reservation held" in line)
            with socket.socket() as probe:
                probe.settimeout(2)
                check("offline does not accept HTTP", probe.connect_ex((HOST, PORT)) != 0)
            denied = subprocess.run(call(root), capture_output=True, text=True, timeout=10)
            check("reserved port rejects another launcher", denied.returncode != 0 and "OSError" not in denied.stderr
                  and "Cannot start the protected candidate" in denied.stderr)
        finally:
            stop_owned(offline)

        server = subprocess.Popen(call(root), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            check("protected launch starts with verified receipt", "Protected synthetic trial:" in server.stdout.readline())
            status, raw = request(ROOT_PATH + "__memo_verified_release__")
            identity = json.loads(raw)
            check("served release identity matches freeze", status == 200 and
                  identity.get("commit") == release["commit"] and identity.get("tree") == release["tree"] and
                  identity.get("receiptSha256") == hashlib.sha256(receipt_path.read_bytes()).hexdigest())
            status, editor = request(ROOT_PATH)
            check("exact origin serves editor bytes", status == 200 and
                  hashlib.sha256(editor).hexdigest() == release["files"]["index.html"])
            check("the explicit browser proxy can reach the same origin",
                  request("http://127.0.0.1:48722" + ROOT_PATH)[0] == 200)
            check("the browser proxy rejects external targets", request("http://protected.invalid" + ROOT_PATH)[0] == 421)
            check("alias host refused", request(ROOT_PATH, "localhost:48722")[0] == 421)
            check("other route refused", request("/other")[0] == 404)
            check("synchronization workspace is not distributed", request(ROOT_PATH + "sync-workspace/index.html")[0] == 404)
            check("serve-only created no profile", not (root / "sr17-protected-runtime").exists())
            migration = "backup-workspace/cycle17-migration.html"
            status, shown = request(ROOT_PATH + migration)
            check("protected origin serves exact migration lab bytes", status == 200 and
                  hashlib.sha256(shown).hexdigest() == release["files"][migration])
            app = root / "app" / "app.js"
            with app.open("ab") as modified:
                modified.write(b"\n/* isolated fault */")
            check("changed file refused by live listener", request(ROOT_PATH + "app.js")[0] == 503)
            bad = subprocess.run(call(root), capture_output=True, text=True, timeout=10)
            check("modified bundle fails preflight", bad.returncode != 0 and
                  "failed verification" in bad.stderr)
        finally:
            _, stderr = stop_owned(server)
            (directory / "server.stderr.txt").write_text(stderr, encoding="utf-8")
    except Exception as error:
        report["error"] = f"{error.__class__.__name__}: {error}"
        raise
    finally:
        report["finished"] = datetime.now(timezone.utc).isoformat()
        (directory / "smoke.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(directory.name, len(cases), "checks")


if __name__ == "__main__":
    main()
