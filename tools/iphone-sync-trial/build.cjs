"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

const root = path.join(__dirname, "../..");
const approvedPaths = [
  "backup-workspace", "sync-workspace",
  "attachment-utils.js", "backup-bundle-utils.js", "export-utils.js", "figure-metadata-utils.js",
  "local-markdown.js", "local-save-state.js", "markdown-bundle-utils.js", "markdown-fence-utils.js",
  "note-conflict-store.js", "note-tombstone.js", "status-time-utils.js", "tags.js",
];
const buildPaths = [
  "scripts/build-sync-fixture.cjs", "tools/iphone-sync-trial/index.html",
  "tools/iphone-sync-trial/recorder.js", "tools/iphone-sync-trial/legacy-zip.py",
];
const git = args => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

async function main() {
  const [revision, destination] = process.argv.slice(2);
  assert.match(revision ?? "", /^[a-f0-9]{40}$/);
  assert.ok(destination, "usage: node tools/iphone-sync-trial/build.cjs <full HEAD> <new directory>");
  const output = path.resolve(destination);
  const head = git(["rev-parse", revision + "^{commit}"]);
  const tree = git(["rev-parse", head + "^{tree}"]);
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), "memo-iphone-trial-"));
  const fixtures = path.join(output, "fixtures");
  try {
    const archive = execFileSync("git", ["archive", head, ...approvedPaths, ...buildPaths], { cwd: root });
    execFileSync("tar", ["-xf", "-", "-C", staging], { input: archive });
    await fs.mkdir(output);
    for (const entry of approvedPaths) {
      await fs.cp(path.join(staging, entry), path.join(output, entry), { recursive: true });
    }
    const trial = path.join(staging, "tools/iphone-sync-trial");
    await fs.copyFile(path.join(trial, "index.html"), path.join(output, "index.html"));
    await fs.copyFile(path.join(trial, "recorder.js"), path.join(output, "trial-recorder.js"));
    for (const dir of ["backup-workspace", "sync-workspace"]) {
      const filename = path.join(output, dir, "index.html");
      const original = await fs.readFile(filename, "utf8");
      // The recovery page's meta policy must also permit the same-origin version file.
      const html = original.replace("script-src 'self'; worker-src", "script-src 'self'; connect-src 'self'; worker-src");
      assert.ok(html.includes("</head>"));
      await fs.writeFile(filename, html.replace("</head>", '  <script type="module" src="/trial-recorder.js"></script>\n</head>'));
    }
    execFileSync(process.execPath, [path.join(staging, "scripts/build-sync-fixture.cjs"), fixtures]);
    execFileSync("python3", [path.join(trial, "legacy-zip.py"), path.join(fixtures, "old-portable.zip")]);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  const { sha256 } = JSON.parse(await fs.readFile(path.join(fixtures, "fixture.json"), "utf8"));
  await fs.writeFile(path.join(output, "trial-version.json"),
    JSON.stringify({ head, tree, fixtureSha256: sha256, instrumentation: "trial-recorder.js" }, null, 2) + "\n");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
