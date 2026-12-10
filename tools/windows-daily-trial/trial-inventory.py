"""Record or compare the dedicated trial folder. Never follow links or junctions."""
from argparse import ArgumentParser
from datetime import datetime, timezone
from hashlib import file_digest
from pathlib import Path
import json
import stat


ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "trial-runtime" / "ntfs-test-folder"
OUTPUT = ROOT / "trial-evidence"
STAGES = ("T0", "T1", "T2", "T3", "T4", "T5")
REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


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
    emit(stage + ".json", {"format": 1, "stage": stage, "operatorNote": label, "startUtc": started,
                          "endUtc": utc(), "scope": "trial-runtime/ntfs-test-folder", "entries": entries})


def load(stage):
    path = OUTPUT / (stage + ".json")
    checked(OUTPUT)
    checked(path)
    value = json.loads(path.read_text(encoding="utf-8"))
    if value["format"] != 1 or value["stage"] != stage or value["scope"] != "trial-runtime/ntfs-test-folder":
        raise ValueError(f"Unexpected manifest identity: {stage}")
    rows = {entry["path"]: entry for entry in value["entries"]}
    if len(rows) != len(value["entries"]):
        raise ValueError(f"Duplicate paths: {stage}")
    return rows


def compare():
    previous = load(STAGES[0])
    transitions = []
    for stage, prior in zip(STAGES[1:], STAGES):
        current = load(stage)
        added = sorted(current.keys() - previous.keys())
        removed = sorted(previous.keys() - current.keys())
        shared = current.keys() & previous.keys()
        changed = [name for name in sorted(shared) if current[name] != previous[name]]
        deltas = [dict(path=name, before=previous[name], after=current[name]) for name in changed]
        transitions.append(dict(previous=prior, current=stage, added=added, deleted=removed, changed=deltas))
        previous = current
    emit("T0-T5-diff.json", {"format": 1, "checkedUtc": utc(), "transitions": transitions})


def main():
    parser = ArgumentParser(description=__doc__)
    operation = parser.add_subparsers(dest="operation", required=True)
    step = operation.add_parser("capture")
    step.add_argument("stage", choices=STAGES)
    step.add_argument("--note", default="")
    operation.add_parser("compare")
    args = parser.parse_args()
    try:
        if args.operation == "capture":
            capture(args.stage, args.note)
        else:
            compare()
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"Inventory halted: {error}\n")


if __name__ == "__main__":
    main()
