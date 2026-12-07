"""Replay BU product exports in two OS processes into fresh, local test directories."""
import argparse
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
from tempfile import mkdtemp


def deliver(connection, root, rows):
    try:
        connection.send(os.getpid())
        while names := connection.recv():
            for name in names:
                target = (root / name).resolve()
                if root not in target.parents:
                    raise ValueError("Unexpected output path in fixture")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(rows[name])
            connection.send("closed")
    finally:
        connection.close()


def receive(pipe):
    if not pipe.poll(20):
        raise TimeoutError("Fixture writer did not acknowledge delivery")
    return pipe.recv()


def replay(root, sources, plan, check_paths, expected):
    root.mkdir()
    writers, pipes, pids = [], [], []
    try:
        for source in sources:
            pipe, child = multiprocessing.Pipe()
            process = multiprocessing.Process(target=deliver, args=(child, root, source))
            process.start()
            child.close()
            writers.append(process)
            pipes.append(pipe)
            pids.append(receive(pipe))
        assert len(set(pids)) == 2 and all(p.is_alive() for p in writers)
        for writer, names in plan:
            pipes[writer].send(names)
            assert receive(pipes[writer]) == "closed"
        observed = [(root / name).read_bytes() for name in check_paths]
        assert observed == [sources[i][name] for i, name in zip(expected, check_paths)]
        return {"case": root.name, "writerPids": pids, "noteAndLedgerWriters": expected,
                "sha256": [hashlib.sha256(data).hexdigest() for data in observed]}
    finally:
        for pipe in pipes:
            try:
                pipe.send([])
            except (BrokenPipeError, EOFError, OSError):
                pass
            pipe.close()
        for p in writers:
            p.join(10)
            if p.is_alive():
                p.terminate()
                p.join()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path, help="BU directory containing bu.json and both product outputs")
    parser.add_argument("output", type=Path, help="Parent for a new test directory")
    args = parser.parse_args()
    result = json.loads((args.fixture / "bu.json").read_bytes())
    if result["status"] != "PASS":
        raise ValueError("A complete BU fixture is required")
    sources = []
    for name in ["v7-output.json", "v8-output.json"]:
        rows = json.loads((args.fixture / name).read_bytes())
        files = {row["name"]: bytes(row["bytes"]) for row in rows}
        if len(files) != len(rows):
            raise ValueError("Duplicate fixture path")
        sources.append(files)
    [note] = [name for name in sources[0] if name.endswith("--bu-shared-fixture.md")]
    ledger = "Memo-Nexus/sync-state.json"
    for rows, key in zip(sources, ["after", "before"]):
        assert hashlib.sha256(rows[note]).hexdigest() == result["lateWrite"][key]
    assert sources[0][ledger] != sources[1][ledger]
    out = Path(mkdtemp(prefix="bu-delivery-", dir=args.output.resolve(strict=True)))
    older, newer = (0, list(sources[0])), (1, list(sources[1]))
    observed = []
    for name, schedule, expected in [
        ("late-old", [newer, older], [0, 0]),
        ("late-new", [older, newer], [1, 1]),
        ("interleaved", [older, newer, (0, [ledger])], [1, 0]),
    ]:
        observed.append(replay(out / name, sources, schedule, [note, ledger], expected))
    with (out / "observed.json").open("x", encoding="utf-8") as stream:
        json.dump(observed, stream, indent=2)
    print(out)


if __name__ == "__main__":
    main()
