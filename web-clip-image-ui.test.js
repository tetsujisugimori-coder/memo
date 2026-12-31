const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const app = fs.readFileSync("app.js", "utf8");
const css = fs.readFileSync("style.css", "utf8");
const popup = fs.readFileSync("extensions/web-clipper/popup.js", "utf8");
const background = fs.readFileSync("extensions/web-clipper/background.js", "utf8");
const manifest = fs.readFileSync("extensions/web-clipper/manifest.json", "utf8");
const e2e = fs.readFileSync("web-clipper.e2e.js", "utf8");

test("確認画面は画像プレビュー、個別選択、全選択・全解除を持つ", () => {
  assert.match(html, /id="webClipImagesSection"[\s\S]*id="selectAllWebClipImagesBtn"[\s\S]*id="clearAllWebClipImagesBtn"[\s\S]*id="webClipImagesList"/);
  assert.match(app, /function renderWebClipImages\(\)/);
  assert.match(app, /data-web-clip-image-index/);
  assert.match(app, /画像を保存できませんでした/);
  assert.match(html, /id="saveWebClipTextOnlyBtn"/);
  assert.match(app, /保存可能\$\{ready\.length\}件・選択\$\{selected\.length\}件/);
});

test("取得画像は既存の添付保存と画像ブロック直列化へ接続する", () => {
  assert.match(app, /prepareAttachmentFile\(webClipImageBlob\(image\), "image", memoId\)/);
  assert.match(app, /putAttachments\(prepared\)/);
  assert.match(app, /serializeImageBlock\(/);
  assert.match(app, /attachment\.source = \{[\s\S]*type: "web-clip"/);
});

test("拡張はページ・選択画像を取得し、リンクのみでは画像を渡さない", () => {
  assert.match(popup, /extractPageContent/);
  assert.match(popup, /extractSelectionContent/);
  assert.match(popup, /chrome\.runtime\.sendMessage/);
  assert.doesNotMatch(popup, /func:\s*MemoNexusClipImageFetcher\.fetchClipImages/);
  assert.match(background, /fetchImagesForMessage/);
  assert.match(background, /return true/);
  assert.match(popup, /mode === "link"[\s\S]*images: \[\]/);
  assert.match(manifest, /"unlimitedStorage"/);
  assert.match(manifest, /"webRequest"/);
  assert.match(background, /observeImageRedirects/);
  assert.match(manifest, /"http:\/\/\*\/\*"/);
  assert.match(manifest, /"https:\/\/\*\/\*"/);
});

test("選択画像の保存失敗では確認画面を維持し、本文のみ保存を明示選択できる", () => {
  assert.match(app, /error\.imageFailures = imageFailures/);
  assert.match(app, /renderWebClipImages\(\)/);
  assert.match(app, /saveWebClip\(\{ textOnly: true \}\)/);
  assert.match(app, /deleteAttachmentRecords\(prepared\.map/);
});

test("同一URLの再クリップは既存メモの更新または新規保存を選べ、失敗画像だけ再試行できる", () => {
  assert.match(html, /id="webClipExistingNoteSection"[\s\S]*webClipSaveMode[\s\S]*value="update"[\s\S]*value="new"/);
  assert.match(html, /id="retryFailedWebClipImagesBtn"/);
  assert.match(app, /normalizeWebClipComparisonUrl/);
  assert.match(app, /memo-nexus-web-clip-retry-images/);
  assert.match(app, /画像なしで保存/);
});

test("再クリップの成功表示は保存確定後だけ行い、失敗時は確認画面と入力を維持する", async () => {
  const start = app.indexOf("async function saveWebClip(");
  const end = app.indexOf("async function saveWebClipFromDialog(", start);
  assert.ok(start >= 0 && end > start);
  const value = (value = "") => ({ value });
  for (const abort of [false, true]) {
    const calls = [];
    const existing = { id: "existing-note" };
    const url = "https://example.invalid/reclip";
    let resolveWrite, rejectWrite;
    const write = new Promise((resolve, reject) => { resolveWrite = resolve; rejectWrite = reject; });
    const context = vm.createContext({
      webClipSaveInProgress: false, webClipImageRetryInProgress: false,
      webClipTransferBlocksSave: () => false,
      webClipUrl: value(url), webClipTitle: value("updated title"), webClipSelection: value("updated body"),
      webClipHost: value(), webClipMode: value("page"), webClipUserMemo: value(), webClipCapturedAt: value(),
      webClipCollection: value("collection"), webClipError: { textContent: "" }, webClipReceivedStatus: { dataset: {} },
      pendingWebClipImages: [], pendingWebClipDiagnostics: {}, pendingWebClipOmittedImageCount: 0,
      validateWebClipUrl: (url) => ({ ok: true, url }),
      normalizeWebClip: (input) => ({ ...input, clipResult: { status: "success", diagnostic: {} } }),
      selectedWebClipUpdateTarget: () => existing, syncWebClipActionButtons() {},
      createWebClipNoteWithImages(title, clip, source, collection, target) {
        assert.equal(title, "updated title");
        assert.equal(clip.selection, "updated body");
        assert.equal(source.url, url);
        assert.equal(collection, "collection");
        assert.equal(target, existing);
        calls.push("write");
        return write;
      },
      createNote() { assert.fail("update must use the existing memo"); },
      getAllNotes() { calls.push("read"); return [existing]; },
      webClipDialog: { close() { calls.push("close"); } },
      renderAll() {}, openNote: (id) => calls.push(id),
      setSaveStatusNotice: (message) => calls.push(message), console: { error() {} }
    });
    const saving = vm.runInContext(`${app.slice(start, end)}\nsaveWebClip()`, context);
    assert.deepEqual(calls, ["write"]);
    if (abort) rejectWrite(new Error("transaction aborted")); else resolveWrite(existing);
    await saving;
    assert.equal(context.webClipSaveInProgress, false);
    if (abort) {
      assert.deepEqual(calls, ["write"]);
      assert.equal(context.webClipReceivedStatus.dataset.outcome, "failure");
      assert.equal(context.webClipSelection.value, "updated body");
    } else {
      assert.deepEqual(calls, ["write", "read", "close", existing.id, "Webクリップを保存しました"]);
    }
  }
});

test("展開読み込み版のmanifestとREADMEの現在版は一致する", () => {
  const readme = fs.readFileSync("extensions/web-clipper/README.md", "utf8");
  const version = JSON.parse(manifest).version;
  assert.ok(readme.includes(`ローカル開発版\`${version}\``));
});

test("MV3 E2Eはmanifest版と保存済みsource版を同じ値で検証する", () => {
  const version = JSON.parse(manifest).version;
  assert.doesNotMatch(e2e, /0\.3\.2/);
  assert.ok(e2e.includes(`locator("#extensionVersion").textContent(), "${version}"`));
  assert.ok(e2e.includes(`extensionVersion: "${version}"`));
});

test("MV3 E2Eは再クリップ更新・新規保存・失敗画像のみ再試行を実動作で検証する", () => {
  assert.match(e2e, /reclip update changed the memo ID/);
  assert.match(e2e, /reclip update changed the collection/);
  assert.match(e2e, /reclip update changed the flag/);
  assert.match(e2e, /reclip update removed unrelated metadata/);
  assert.match(e2e, /old Web Clipper attachments remain after replacement/);
  assert.match(e2e, /new reclip save changed the existing note/);
  assert.match(e2e, /retryFailedWebClipImagesBtn/);
  assert.match(e2e, /retried image was not saved as an attachment/);
});

test("確認画面はモバイルで1列になり内部スクロールする", () => {
  assert.match(css, /\.web-clip-images-list[^}]*overflow:\s*auto/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.web-clip-images-list\s*\{[^}]*grid-template-columns:\s*1fr/);
});

test("成功・部分成功・失敗を意味付き状態で表示し、保存失敗でも入力と再試行経路を保つ", () => {
  assert.match(app, /webClipReceivedStatus\.dataset\.outcome = transferError \|\| pendingWebClipReceiveError/);
  assert.match(css, /\.web-clip-status\[data-outcome="success"\]/);
  assert.match(css, /\.web-clip-status\[data-outcome="partial"\]/);
  assert.match(css, /\.web-clip-status\[data-outcome="failure"\]/);
  assert.match(app, /let webClipSaveInProgress = false/);
  assert.match(app, /let webClipImageRetryInProgress = false/);
  assert.match(app, /if \(webClipSaveInProgress \|\| webClipImageRetryInProgress \|\| webClipTransferBlocksSave\(\)\) return/);
  assert.match(app, /saveWebClipBtn\.disabled = disabled/);
  assert.match(app, /saveWebClipTextOnlyBtn\.disabled = disabled/);
  assert.match(app, /activeWebClipImageRetry !== retryState/);
  assert.match(app, /rebuildPendingWebClipResult\(\)/);
  assert.match(app, /clipResult: rebuildClipResultForImages/);
  assert.match(app, /clipResult: clip\.clipResult/);
  assert.match(app, /入力内容は保持されています。再試行してください。/);
  assert.doesNotMatch(app, /webClipError\.textContent = `保存に失敗しました: \$\{error\.message/);
});

test("Memo-NexusのMarkdown ZIPを画像付きで再取り込みできる入口を持つ", () => {
  assert.match(html, /id="settingsImportMarkdownZipBtn"[\s\S]*id="importMarkdownZipInput"/);
  assert.match(app, /function importMarkdownZip\(file\)/);
  assert.match(app, /buildMarkdownBundleImport/);
});
