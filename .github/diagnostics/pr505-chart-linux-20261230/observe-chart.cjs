"use strict";

const fs = require("node:fs");
const path = require("node:path");

if (path.basename(process.argv[1] ?? "") === "chart-block.e2e.js") observe();

function observe() {
  const output = process.env.MEMO_CHART_OBSERVATION_FILE;
  if (!output) throw new Error("Missing observation output path");
  const playwright = require(path.join(process.cwd(), "node_modules", "playwright"));
  const timing = require(path.join(process.cwd(), "e2e-timing.js"));
  let inTargetFeature = false;
  const createTiming = timing.createE2eTiming;
  timing.createE2eTiming = (...args) => {
    const report = createTiming(...args);
    const feature = report.feature;
    report.feature = (name, run) => feature(name, async controls => {
      if (name !== "chart-multi-series") return run(controls);
      inTargetFeature = true;
      try {
        return await run(controls);
      } finally {
        inTargetFeature = false;
      }
    });
    return report;
  };

  function installRecorder() {
    const chartSelector = '.chart-block-editor[data-chart-id="legacy-multi"]';
    const valueSelector = '.chart-block-item-row[data-chart-item-index="1"] input[data-chart-series-value][data-chart-series-index="0"]';
    const observed = [];
    const nodeIds = new WeakMap();
    let nextNode = 0;
    let dropped = 0;

    function nodeInfo(node) {
      if (!(node instanceof Element)) return null;
      if (!nodeIds.has(node)) nodeIds.set(node, ++nextNode);
      return {
        node: nodeIds.get(node), tag: node.tagName, connected: node.isConnected,
        label: node.getAttribute("aria-label"), action: node.getAttribute("data-chart-action"),
        row: node.closest(".chart-block-item-row")?.dataset.chartItemIndex ?? null,
        value: node instanceof HTMLInputElement ? node.value : null,
        invalid: node.getAttribute("aria-invalid"),
      };
    }

    function snapshot() {
      const panel = document.querySelector(chartSelector);
      const model = window.MemoNexusChartBlockUtils?.splitChartBlocks(document.getElementById("editor")?.value ?? "")
        .find(part => part.type === "chart" && part.chart?.id === "legacy-multi")?.chart;
      return {
        panel: nodeInfo(panel), input: nodeInfo(panel?.querySelector(valueSelector)),
        focus: nodeInfo(document.activeElement), warning: panel?.querySelector(".chart-block-status")?.textContent ?? null,
        domOrder: [...(panel?.querySelectorAll('input[data-chart-item-field="label"]') ?? [])].map(input => input.value),
        modelOrder: model?.items.map(item => item.label) ?? null,
        modelValues: model?.series.map(series => series.values) ?? null,
      };
    }

    function record(type, extra) {
      if (observed.length === 1000) {
        dropped++;
        return;
      }
      const t = performance.now();
      observed.push({ seq: observed.length + 1, t, type, ...extra, ...snapshot() });
    }

    for (const type of ["pointerdown", "click", "input", "change", "focusin", "focusout"]) {
      document.addEventListener(type, event => {
        if (!event.target.closest?.(chartSelector)) return;
        if ((type === "click" || type === "pointerdown") && !event.target.closest('[data-chart-action^="move-item-"]')) return;
        record(type, { target: nodeInfo(event.target), related: nodeInfo(event.relatedTarget), trusted: event.isTrusted });
      }, { capture: true, passive: true });
    }
    document.addEventListener("click", event => {
      if (!event.target.closest?.(`${chartSelector} [data-chart-action^="move-item-"]`)) return;
      record("click-bubble-after-chart-handler", { target: nodeInfo(event.target), trusted: event.isTrusted });
    }, { passive: true });

    document.addEventListener("DOMContentLoaded", () => {
      const host = document.getElementById("chartBlockEditors");
      if (!host) return;
      const observer = new MutationObserver(records => {
        if (!host.querySelector(chartSelector) && !observed.length) return;
        const changes = records.filter(rec => {
          const element = rec.target instanceof Element ? rec.target : rec.target.parentElement;
          return element === host || element?.closest(chartSelector);
        });
        if (changes.length) record("mutation-delivery", { changes: changes.map(rec => ({
          target: nodeInfo(rec.target), type: rec.type, attribute: rec.attributeName,
          added: [...rec.addedNodes].map(nodeInfo), removed: [...rec.removedNodes].map(nodeInfo),
        })) });
      });
      observer.observe(host, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ["aria-invalid", "aria-label", "disabled", "hidden"] });
    }, { once: true });

    window.readChartObservation = phase => {
      record(phase, {});
      return { clock: "performance.now ms in this document", dropped, observed, final: snapshot() };
    };
  }

  const launch = playwright.webkit.launch.bind(playwright.webkit);
  playwright.webkit.launch = async (...args) => {
    const browser = await launch(...args);
    console.log("CHART_OBSERVATION_BROWSER", browser.version());
    if (browser.version() !== "26.5") {
      await browser.close();
      throw new Error("Unexpected WebKit runtime version");
    }
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async (...options) => {
      const page = await newPage(...options);
      if (!inTargetFeature) return page;
      await page.addInitScript(installRecorder);
      let captured = false;
      const capture = async phase => {
        if (captured) return;
        try {
          const data = await page.evaluate(label => window.readChartObservation?.(label), phase);
          fs.writeFileSync(output, JSON.stringify({ phase, data: data ?? null }, null, 2), { flag: "wx" });
          captured = true;
        } catch (error) {
          console.error("CHART_OBSERVATION_CAPTURE_ERROR", String(error));
        }
      };
      const wait = page.waitForFunction.bind(page);
      page.waitForFunction = async (predicate, ...arguments_) => {
        const source = String(predicate);
        if (!source.includes("2件目の売上の数値") || !source.includes("数値は有限な数値を入力してください")) {
          return wait(predicate, ...arguments_);
        }
        console.log("CHART_OBSERVATION_TARGET_WAIT_REACHED");
        try {
          const result = await wait(predicate, ...arguments_);
          await capture("target wait passed");
          return result;
        } catch (error) {
          await capture("target wait failed");
          try {
            await page.screenshot({
              path: path.join(path.dirname(output), "target-wait-failed.png"), timeout: 5000,
            });
          } catch (screenshotError) {
            console.error("CHART_OBSERVATION_SCREENSHOT_ERROR", String(screenshotError));
          }
          throw error;
        }
      };
      const close = page.close.bind(page);
      page.close = async (...arguments_) => {
        if (!captured) await capture("target wait not captured before page close");
        return close(...arguments_);
      };
      return page;
    };
    return browser;
  };
}
