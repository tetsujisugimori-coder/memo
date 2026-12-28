"""Validate the original CI ZIP without extracting any entry."""
import argparse
import hashlib
import json
from pathlib import PurePosixPath
import re
import stat
import zipfile

HEX_SHA = re.compile(r"[0-9a-f]{40}")
MANIFEST = "manifest.json"


def safe_name(name):
    return bool(name and not name.startswith("/") and all(
        re.fullmatch(r"[A-Za-z0-9_.-]+", part) and not part.startswith(".")
        for part in name.split("/")
    ) and PurePosixPath(name).as_posix() == name)


def verify(path, head=None, tree=None, run=None, job=None):
    with zipfile.ZipFile(path) as archive:
        entries = {}
        seen = set()
        for info in archive.infolist():
            name = info.filename.removesuffix("/") if info.is_dir() else info.filename
            if not safe_name(name) or stat.S_ISLNK(info.external_attr >> 16) or name.casefold() in seen:
                raise ValueError("unsafe or duplicate ZIP entry: " + name)
            seen.add(name.casefold())
            if not info.is_dir():
                entries[name] = info
        manifest = json.loads(archive.read(entries.pop(MANIFEST)))
        if manifest.get("schema") != "memo-nexus-ci-evidence/v1":
            raise ValueError("wrong manifest schema")
        rows = {row["path"]: row for row in manifest["generated"]}
        if len(rows) != len(manifest["generated"]) or set(rows) != set(entries):
            raise ValueError("ZIP and manifest file sets differ")
        for name, info in entries.items():
            row = rows[name]
            with archive.open(info) as data:
                digest = hashlib.file_digest(data, "sha256").hexdigest()
            if row["bytes"] != info.file_size or row["sha256"] != digest:
                raise ValueError("ZIP and manifest bytes differ: " + name)
        expected = manifest["expected"]
        missing = sorted(set(expected) - set(rows))
        unexpected = sorted(set(rows) - set(expected))
        if (len(expected) != len(set(expected))
                or missing != sorted(manifest["missing"])
                or unexpected != sorted(manifest["unexpected"])):
            raise ValueError("manifest expectation bookkeeping differs")
        target = manifest["target"]
        for expected_value, actual in (
            (head, target["head"]), (tree, target["tree"]), (run, manifest["runId"]), (job, manifest["jobId"])
        ):
            if expected_value is not None and str(expected_value) != str(actual):
                raise ValueError("manifest belongs to a different target or CI job")
        complete = manifest["completeness"] == "PASS"
        if complete and (
            missing or unexpected or manifest["issues"]
            or manifest["outcome"] != "success" or manifest["producerState"] != "success"
            or set(manifest["observed"]) != set(rows)
            or not HEX_SHA.fullmatch(target["head"] or "") or not HEX_SHA.fullmatch(target["tree"] or "")
            or not HEX_SHA.fullmatch((manifest["checkout"] or {}).get("head", ""))
            or not HEX_SHA.fullmatch((manifest["checkout"] or {}).get("tree", ""))
            or not str(manifest["runId"]).isdigit() or not str(manifest["jobId"]).isdigit()
        ):
            raise ValueError("invalid successful manifest")
        if manifest["completeness"] not in {"PASS", "PARTIAL", "UNKNOWN"}:
            raise ValueError("unknown completeness")
        return {"artifact": manifest["artifact"], "entries": len(entries), "bytesMatch": True,
                "completeness": manifest["completeness"], "jobId": manifest["jobId"],
                "runId": manifest["runId"], "target": target, "checkout": manifest["checkout"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip")
    parser.add_argument("--head")
    parser.add_argument("--tree")
    parser.add_argument("--run")
    parser.add_argument("--job")
    args = parser.parse_args()
    result = verify(args.zip, args.head, args.tree, args.run, args.job)
    print(json.dumps(result))
    return 0 if result["completeness"] == "PASS" else 2


if __name__ == "__main__":
    raise SystemExit(main())
