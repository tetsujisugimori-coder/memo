"""Build a synthetic version 2 portable ZIP for the selected-rescue trial."""
import json
import sys
from zipfile import ZipFile, ZipInfo

entries = {
    "manifest.json": json.dumps({
        "format": "memo-nexus-backup", "version": 2,
        "exportedAt": "2000-01-01T00:00:00.000Z",
    }),
    "collections.json": "[]",
    "tags.json": "[]",
    "notes/selected.md": "---\nmemoNexusId: trial-old-selected\ntitle: Selected\n"
        'createdAt: "2000-01-01T00:00:00.000Z"\n'
        'updatedAt: "2000-01-01T00:00:00.000Z"\n'
        "---\n\nSelected synthetic text\n",
}
with ZipFile(sys.argv[1], "x") as archive:
    for name, contents in entries.items():
        archive.writestr(ZipInfo(name), contents.encode("utf-8"))
