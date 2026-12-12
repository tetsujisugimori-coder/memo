"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const readme = fs.readFileSync("README.md", "utf8");
const backup = fs.readFileSync("backup-bundle-utils.js", "utf8");
const tableBlocks = fs.readFileSync("table-block-utils.js", "utf8");
const chartBlocks = fs.readFileSync("chart-block-utils.js", "utf8");
const codexRuntime = fs.readFileSync("codex-bridge-runtime.js", "utf8");
const extensionManifest = JSON.parse(fs.readFileSync("extensions/web-clipper/manifest.json", "utf8"));
const packageMetadata = JSON.parse(fs.readFileSync("package.json", "utf8"));

test("現在のアプリ版とリリース名を0.5.0 Bridge Updateへ統一する", () => {
  assert.match(app, /const APP_VERSION = "0\.5\.0";/);
  assert.match(app, /const APP_LABEL = "Bridge Update";/);
  assert.match(app, /const APP_BUILD = "2026-08-19";/);
  assert.match(app, /Memo Nexus v\$\{APP_VERSION\} "\$\{APP_LABEL\}" \(\$\{APP_BUILD\}\)/);
  assert.match(app, /element\.textContent = `v\$\{APP_VERSION\} "\$\{APP_LABEL\}"`/);
  assert.match(app, /buildManifest\(\{ appVersion: APP_VERSION/);
  assert.equal((readme.match(/v0\.5\.0 "Bridge Update"/g) || []).length, 2);
});

test("全ローカルCSS・JavaScriptを0.5.0のキャッシュ識別子で読み込む", () => {
  const assetVersions = [...html.matchAll(/(?:href|src)="(?!https?:)([^"?]+)\?v=([^"]+)"/g)]
    .map((match) => ({ path: match[1], version: match[2] }));
  assert.equal(assetVersions.length, 77);
  assert.equal(assetVersions.filter(asset => asset.path === "attachment-storage-preview.js").length, 1);
  assert.ok(html.indexOf("attachment-storage-preview.js?") < html.indexOf("app.js?"));
  assert.ok(assetVersions.some(asset => asset.path === "local-generation.js"));
  assert.ok(assetVersions.some(asset => asset.path === "backup-workspace/snapshot-lock.js"));
  assetVersions.forEach(({ path, version }) => {
    assert.match(version, path === "startup-resilience.js" ? /^20261129-\d+$/ : /^0\.5\.0-\d+$/, `${path}のキャッシュ識別子`);
  });
  assert.match(html, /markdown-fence-utils\.js\?v=0\.5\.0-1/);
  assert.ok(html.indexOf("markdown-fence-utils.js?") < html.indexOf("timeline-block-utils.js?"));
  assert.match(html, /note-tombstone\.js\?v=0\.5\.0-4/);
  assert.match(html, /note-save-foundation\.js\?v=0\.5\.0-8/);
  assert.match(html, /typing-derived-ui-scheduler\.js\?v=0\.5\.0-4/);
  assert.match(html, /draft-mirror-scheduler\.js\?v=0\.5\.0-2/);
  assert.match(html, /term-link-utils\.js\?v=0\.5\.0-6/);
  assert.match(html, /memo-link-utils\.js\?v=0\.5\.0-3/);
  assert.match(html, /style\.css\?v=0\.5\.0-121/);
  assert.match(html, /<script src="source-utils\.js\?v=0\.5\.0-8"><\/script>/);
  assert.ok(html.indexOf('src="source-utils.js?v=0.5.0-8"') < html.indexOf('src="app.js?v='));
  assert.match(html, /chart-png-export\.js\?v=0\.5\.0-4/);
  assert.ok(html.indexOf("chart-png-export.js?") < html.indexOf("app.js?"));
  assert.match(html, /chart-block-utils\.js\?v=0\.5\.0-31/);
  assert.match(html, /logo-animation-utils\.js\?v=0\.5\.0-8/);
  assert.match(html, /editor-caret-animation-utils\.js\?v=0\.5\.0-2/);
  assert.match(html, /layout-resize-utils\.js\?v=0\.5\.0-2/);
  assert.match(html, /geometry-block-utils\.js\?v=0\.5\.0-18/);
  assert.match(html, /geometry-editor-utils\.js\?v=0\.5\.0-15/);
  assert.match(html, /geometry-svg-renderer\.js\?v=0\.5\.0-16/);
  assert.match(html, /geometry-block-editor\.js\?v=0\.5\.0-20/);
  assert.match(html, /web-clip-utils\.js\?v=0\.5\.0-7/);
  assert.match(html, /extensions\/web-clipper\/clip-result\.js\?v=0\.5\.0-1/);
  assert.match(html, /extensions\/web-clipper\/transfer-lifecycle\.js\?v=0\.5\.0-2/);
  assert.match(html, /web-clipper-config\.js\?v=0\.5\.0-4/);
  assert.match(html, /table-file-export-utils\.js\?v=0\.5\.0-4/);
  assert.deepEqual(assetVersions.filter(asset => asset.path === "app.js").map(asset => asset.version), ["0.5.0-235"]);
  assert.deepEqual(assetVersions.filter(asset => asset.path === "startup-resilience.js").map(asset => asset.version), ["20261129-3"]);
  for (const asset of ["note-conflict-ui.js", "note-conflict.css"]) {
    assert.deepEqual(assetVersions.filter(item => item.path === asset).map(item => item.version), ["0.5.0-2"]);
  }
  assert.deepEqual(assetVersions.filter(item => item.path === "note-conflict-store.js").map(item => item.version), ["0.5.0-3"]);
  assert.deepEqual(assetVersions.filter(item => item.path === "daily-trial-context.js").map(item => item.version), ["0.5.0-4"]);
  assert.match(html, /feature-palette\.js\?v=0\.5\.0-2/);
  assert.match(html, /report-print\.css\?v=0\.5\.0-3/);
});

test("本体リリースと各形式のバージョンを確認する", () => {
  assert.match(app, /const DB_VERSION = 8;/);
  assert.match(backup, /const BACKUP_VERSION = 6;/);
  assert.match(tableBlocks, /const TABLE_BLOCK_VERSION = 1;/);
  assert.match(chartBlocks, /const CHART_BLOCK_VERSION = 1;/);
  assert.match(codexRuntime, /clientInfo: \{ name: "memo-nexus-codex-chat", version: "0\.1\.1" \}/);
  assert.equal(extensionManifest.manifest_version, 3);
  assert.equal(extensionManifest.version, "0.3.8");
  assert.equal(Object.hasOwn(packageMetadata, "version"), false);
});
