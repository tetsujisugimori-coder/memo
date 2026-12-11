"""Verify an isolated publication rehearsal. Never deploy or contact a service."""
from argparse import ArgumentParser
from datetime import datetime, timezone
from hashlib import file_digest
from pathlib import Path
from re import fullmatch
from subprocess import check_output
import json

REPOSITORY = Path(__file__).resolve().parents[2]


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def git_object(spec):
    return check_output(["git", "rev-parse", "--verify", spec], cwd=REPOSITORY, text=True).strip()


def verify(approval, artifact, backup, journal):
    if approval["scope"] != "isolated-rehearsal" or approval["destination"] != "loopback-only":
        raise ValueError("Use an approval for the isolated loopback rehearsal.")
    identifier = approval["approvalId"]
    if not fullmatch(r"[0-9a-f]{32}", identifier):
        raise ValueError("Expected a unique 128-bit approval ID.")
    if (approval["head"], approval["tree"]) != (git_object("HEAD"), git_object("HEAD^{tree}")):
        raise ValueError("The approval does not match this commit and tree.")
    expires = datetime.fromisoformat(approval["expiresAt"])
    if expires.tzinfo is None or expires <= datetime.now(timezone.utc):
        raise ValueError("The rehearsal approval has expired.")
    if not artifact.is_file() or artifact.stat().st_size == 0 or sha256(artifact) != approval["artifactSha256"]:
        raise ValueError("Artifact SHA-256 differs from the approval.")
    if not backup.is_file() or backup.stat().st_size == 0 or sha256(backup) != approval["backupSha256"]:
        raise ValueError("Prior recovery backup is missing or differs.")
    if artifact.samefile(backup) or approval["artifactSha256"] == approval["backupSha256"]:
        raise ValueError("Prior recovery backup must be a distinct artifact.")
    if approval["rollback"] != "read-only-separated-origin":
        raise ValueError("Use the isolated read-only rescue path for rehearsal recovery.")
    journal.mkdir(parents=True, exist_ok=True)
    receipt = journal / (identifier + ".json")
    result = {**approval, "verifiedAt": datetime.now(timezone.utc).isoformat(),
              "deployed": False, "result": "verified-isolated-rehearsal"}
    # An exclusive create makes simultaneous attempts and later replays fail closed.
    with receipt.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, indent=2)
        stream.write("\n")
    return result


def main():
    parser = ArgumentParser(description=__doc__)
    for field in ("approval", "artifact", "backup", "journal"):
        parser.add_argument(field, type=Path)
    args = parser.parse_args()
    try:
        result = verify(json.loads(args.approval.read_text(encoding="utf-8")), args.artifact, args.backup, args.journal)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"Rehearsal refused: {error}\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
