"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

function injectOnce(source, anchor, replacement) {
  if (source.indexOf(anchor) < 0 || source.indexOf(anchor) !== source.lastIndexOf(anchor)) {
    throw Error("Expected one matching test boundary: " + anchor);
  }
  return source.replace(anchor, () => replacement);
}

function browserProbe(lowOverhead) {
  const records = [];
  let active = false;
  let seenExpected = false;
  let valueSetterObserved = false;
  const describe = (body) => ({
    category: typeof body !== "string" ? "absent"
      : body === "alpha beta gamma" ? "expected"
      : body.includes("memo-nexus:geometry-block") ? "previous-geometry" : "other",
    value: typeof body === "string" ? body.slice(0, 2048) : null,
  });
  function mark(stage, writer = null) {
    if (stage === "geometry-inserted" || stage === "geometry-button-click") active = true;
    if (!active || records.length >= 100) return;
    const note = currentNote();
    const state = note && noteSaveFoundation.getState?.(note.id);
    if (editor.value === "alpha beta gamma") seenExpected = true;
    records.push({
      stage,
      writer,
      tMs: Math.round(performance.now() * 10) / 10,
      body: describe(editor.value),
      model: describe(note?.body),
      pending: describe(pendingTablePaste?.editorValue ?? preparedTableFileImport?.editorValue),
      selection: [editor.selectionStart, editor.selectionEnd, editor.selectionDirection],
      pendingSelection: pendingTablePaste
        ? [pendingTablePaste.selectionStart, pendingTablePaste.selectionEnd] : null,
      focus: document.activeElement?.id || null,
      editing: noteSaveFoundation.isDirty(currentId),
      scheduledSave: saveTimer !== null,
      revision: note?.revision ?? null,
      updatedAt: note?.updatedAt ?? null,
      saveStatus: state?.status ?? null,
      dialog: tablePasteDialog.open,
    });
  }
  if (lowOverhead) {
    const prototype = HTMLTextAreaElement.prototype;
    const nativeValue = Object.getOwnPropertyDescriptor(prototype, "value");
    if (nativeValue?.configurable && nativeValue.get && nativeValue.set) {
      Object.defineProperty(prototype, "value", { ...nativeValue, set(value) {
        nativeValue.set.call(this, value);
        if (active && this.id === "editor") {
          const previousGeometry = seenExpected && String(value).includes("memo-nexus:geometry-block");
          mark("js-textarea-value-set", previousGeometry ? new Error().stack?.split("\n").slice(1, 8) : null);
        }
      } });
      valueSetterObserved = true;
    }
  }
  const watchEvents = ["beforeinput", "input", "pointerdown", "click", "cancel", "close", "keydown", "focusin"];
  for (const type of watchEvents) {
    document.addEventListener(type, (event) => {
      if (lowOverhead && type === "click" && event.target.closest?.("#insertGeometryBtn")) {
        mark("geometry-button-click");
      }
      if (!active) return;
      const target = event.target;
      if (target === editor && ["beforeinput", "input", "focusin"].includes(type)) {
        mark("editor-" + type + (event.inputType ? "-" + event.inputType : ""));
      } else if (target.closest?.("#importTableFileBtn") && (type === "pointerdown" || type === "click")) {
        mark("csv-button-" + type);
      } else if (tablePasteDialog.contains(target) && (type === "cancel" || type === "close" || event.key === "Escape")) {
        mark("csv-dialog-" + type);
      }
    }, { capture: true, passive: true });
  }
  new MutationObserver((changes) => {
    if (active && changes.some((change) => change.target === tablePasteDialog)) {
      mark(tablePasteDialog.open ? "dialog-shown" : "dialog-closed");
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["open"] });

  window.__pr459CsvProbe = {
    mark,
    async result() {
      if (!active) return { records, stored: null, observation: "prefix-not-reached" };
      mark("final-before-idb-read");
      try {
        const stored = await new Promise((resolve, reject) => {
          const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(currentId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return { records, valueSetterObserved, stored: { body: describe(stored?.body), revision: stored?.revision ?? null } };
      } catch (error) {
        return { records, stored: null, idbError: error.name };
      }
    },
  };
}

function buildPrefix(source, mode) {
  const cut = source.indexOf('    await clickPaletteControl(page, "addExplanationBtn");');
  const cleanup = source.lastIndexOf("  } finally {");
  if (cut < 0 || cleanup <= cut) throw Error("Could not isolate the existing CSV test prefix");
  source = source.slice(0, cut) + '    console.log("CSV_CANCEL_ASSERTIONS_PASSED");\n' + source.slice(cleanup);
  if (mode === "plain") return source;
  const lowOverhead = mode === "low-overhead";

  source = injectOnce(source, "  let desktopContext;", "  let desktopContext, diagnosticPage;");
  source = injectOnce(source, "    const page = await context.newPage();",
    "    await context.addInitScript(" + browserProbe.toString() + ", " + lowOverhead + ");\n" +
    "    const page = await context.newPage();\n    diagnosticPage = page;");
  const geometry = '    await clickPaletteControl(page, "insertGeometryBtn");\n' +
    '    assert.match(await page.locator("#editor").inputValue(), /^ABC[\\s\\S]+DEF$/);';
  if (!lowOverhead) {
    source = injectOnce(source, geometry, geometry +
      '\n    await page.evaluate(() => window.__pr459CsvProbe.mark("geometry-inserted"));');
  }
  source = injectOnce(source,
    "  await page.evaluate(async ({start,end}) => { await saveCurrentNote(); editor.setSelectionRange(start,end); }, {start,end});",
    "  await page.evaluate(async ({start,end}) => {\n" +
      '    window.__pr459CsvProbe.mark("setText-after-fill-before-save");\n' +
      "    await saveCurrentNote(); editor.setSelectionRange(start,end);\n" +
      '    window.__pr459CsvProbe.mark("setText-complete");\n' +
      "  }, {start,end});");
  if (!lowOverhead) {
    source = injectOnce(source, '    const chooser = page.waitForEvent("filechooser");',
      '    await page.evaluate(() => window.__pr459CsvProbe.mark("before-csv-start"));\n' +
      '    const chooser = page.waitForEvent("filechooser");');
    const cancel = '    assert.equal(await page.locator("#featurePalette").isVisible(), true, "dialog Escape does not close palette");';
    source = injectOnce(source, cancel,
      '    await page.evaluate(() => window.__pr459CsvProbe.mark("after-cancel"));\n' + cancel);
  }
  source = injectOnce(source, "  } finally {\n    await desktopContext?.close();",
    "  } finally {\n    if (diagnosticPage) {\n" +
      "      try {\n" +
      "        const result = await diagnosticPage.evaluate(() => window.__pr459CsvProbe.result());\n" +
      '        fs.writeFileSync(path.join(output,"observations.json"),JSON.stringify(result,null,2));\n' +
      '      } catch (error) { console.error("Read-only observation failed:", error.message); }\n' +
      "    }\n    await desktopContext?.close();");
  return source;
}

const root = path.resolve(process.argv[2]);
const mode = process.argv[3];
if (!["plain", "trace", "low-overhead"].includes(mode)) throw Error("Expected plain, trace or low-overhead");
const filename = path.join(root, "feature-palette.e2e.js");
const source = buildPrefix(fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n"), mode);
if (process.argv[4] === "--compile-only") {
  new vm.Script(source, { filename });
} else {
  const diagnostic = new Module(filename, module);
  diagnostic.filename = filename;
  diagnostic.paths = Module._nodeModulePaths(root);
  diagnostic._compile(source, filename);
}
