"""Record or compare the dedicated trial folder. Never follow links or junctions."""
from argparse import ArgumentParser
from base64 import b64decode
from datetime import datetime, timezone
from hashlib import file_digest, sha256
from pathlib import Path
import json
import stat


ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "trial-runtime" / "ntfs-test-folder"
OUTPUT = ROOT / "trial-evidence"
STAGES = ("T0", "T1", "T2", "T3", "T4", "T5")
REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
RESCUE_LIMIT = 96 * 1024 * 1024


def kit_identity():
    manifest = ROOT / "manifest.json"
    checked(manifest)
    data = json.loads(manifest.read_text(encoding="utf-8"))
    return {key: data[key] for key in ("head", "tree", "testSpec", "origin")}


def utc(ns=None):
    if ns is None:
        return datetime.now(timezone.utc).isoformat()
    return datetime.fromtimestamp(ns / 1e9, timezone.utc).isoformat()


def checked(path):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & REPARSE:
        raise ValueError(f"Link or reparse point refused: {path.relative_to(ROOT)}")
    return info


def fingerprint(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def scan(path, entries):
    before = checked(path)
    row = {"path": path.relative_to(TARGET).as_posix(), "modifiedUtc": utc(before.st_mtime_ns),
           "modifiedNs": before.st_mtime_ns}
    if stat.S_ISDIR(before.st_mode):
        row["type"] = "directory"
        entries.append(row)
        for entry in sorted(path.iterdir()):
            scan(entry, entries)
    elif stat.S_ISREG(before.st_mode):
        with path.open("rb") as stream:
            row.update(type="file", size=before.st_size, sha256=file_digest(stream, "sha256").hexdigest())
        entries.append(row)
    else:
        raise ValueError(f"Unsupported entry: {row['path']}")
    if fingerprint(before) != fingerprint(checked(path)):
        raise ValueError(f"Changed during scan: {row['path']}")


def emit(name, value):
    OUTPUT.mkdir(exist_ok=True)
    checked(OUTPUT)
    with (OUTPUT / name).open("x", encoding="utf-8") as file:
        json.dump(value, file, ensure_ascii=False, indent=2)
        file.write("\n")


def capture(stage, label):
    checked(TARGET.parent)
    if not stat.S_ISDIR(checked(TARGET).st_mode):
        raise ValueError("Dedicated capture target must be a directory.")
    started = utc()
    entries = []
    scan(TARGET, entries)
    emit(stage + ".json", {"format": 1, "kit": kit_identity(), "stage": stage, "operatorNote": label, "startUtc": started,
                          "endUtc": utc(), "scope": "trial-runtime/ntfs-test-folder", "entries": entries})


def load(stage, identity):
    path = OUTPUT / (stage + ".json")
    checked(OUTPUT)
    checked(path)
    value = json.loads(path.read_text(encoding="utf-8"))
    if (value["format"] != 1 or value["kit"] != identity or value["stage"] != stage
            or value["scope"] != "trial-runtime/ntfs-test-folder"):
        raise ValueError(f"Unexpected manifest identity: {stage}")
    rows = {entry["path"]: entry for entry in value["entries"]}
    if len(rows) != len(value["entries"]):
        raise ValueError(f"Duplicate paths: {stage}")
    return rows


def compare():
    identity = kit_identity()
    previous = load(STAGES[0], identity)
    transitions = []
    for stage, prior in zip(STAGES[1:], STAGES):
        current = load(stage, identity)
        added = sorted(current.keys() - previous.keys())
        removed = sorted(previous.keys() - current.keys())
        shared = current.keys() & previous.keys()
        changed = [name for name in sorted(shared) if current[name] != previous[name]]
        deltas = [dict(path=name, before=previous[name], after=current[name]) for name in changed]
        transitions.append(dict(previous=prior, current=stage, added=added, deleted=removed, changed=deltas))
        previous = current
    emit("T0-T5-diff.json", {"format": 1, "kit": identity, "checkedUtc": utc(), "transitions": transitions})


def verify_rescue(path):
    with path.open("rb") as stream:
        raw = stream.read(RESCUE_LIMIT + 1)
    if len(raw) > RESCUE_LIMIT:
        raise ValueError("Rescue JSON exceeds this verifier's 96 MiB limit.")
    data = json.loads(raw)
    if data["format"] != "memo-nexus-emergency-extract-v1" or data["restoreAllowed"] is not False:
        raise ValueError("Expected a Memo-Nexus emergency extract.")
    records = data["records"]
    kinds = ("notes", "collections", "tags", "attachments", "drafts", "note-conflicts", "note-tombstones")
    if any(not isinstance(records[kind], list) for kind in kinds):
        raise ValueError("Invalid rescue record lists.")
    for position, attachment in enumerate(records["attachments"], 1):
        if attachment["encoding"] != "base64":
            raise ValueError(f"Unexpected encoding on attachment {position}.")
        body = b64decode(attachment["data"], validate=True)
        if len(body) != attachment["size"] or sha256(body).hexdigest() != attachment["sha256"]:
            raise ValueError(f"Size or SHA-256 mismatch on attachment {position}.")
    digest = sha256(raw).hexdigest()
    emit("rescue-readback-" + digest + ".json", {"format": 1, "kit": kit_identity(),
         "checkedUtc": utc(), "extractSha256": digest, "bytes": len(raw), "scope": data["scope"],
         "counts": {kind: len(records[kind]) for kind in kinds}, "attachmentBytes": "verified",
         "sourceLatestness": "unknown", "restoreAllowed": False})
    print("救済JSONと添付の再読込みが完了しました。SHA-256 " + digest)


def main():
    parser = ArgumentParser(description=__doc__)
    operation = parser.add_subparsers(dest="operation", required=True)
    step = operation.add_parser("capture")
    step.add_argument("stage", choices=STAGES)
    step.add_argument("--note", default="")
    operation.add_parser("compare")
    rescue = operation.add_parser("verify-rescue")
    rescue.add_argument("path", type=Path)
    args = parser.parse_args()
    try:
        if args.operation == "capture":
            capture(args.stage, args.note)
        elif args.operation == "compare":
            compare()
        else:
            verify_rescue(args.path)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"Inventory halted: {error}\n")


if __name__ == "__main__":
    main()
