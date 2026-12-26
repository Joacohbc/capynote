// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { initCore, limits } from "@/core.ts";
import { hydrateDocJson } from "@/document/docJson.ts";
import { normalizeLinkTarget } from "@/document/links.ts";
import { parseMarkdownToBlocks } from "@/document/markdown.ts";
import { appendRuns, renderBlock, runsOf } from "@/editor/dom.ts";
import { createEditorController } from "@/editor/controller.ts";

const wasmBytes = readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));
beforeAll(async () => { await initCore(wasmBytes); });

const text = (value, link = null) => ({
  type: "text",
  text: value,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  link,
});

describe("link allowlist", () => {
  it("keeps http(s) and mailto and rejects other schemes or relative targets", () => {
    expect(normalizeLinkTarget("https://example.com/a")).toBe("https://example.com/a");
    expect(normalizeLinkTarget("  http://example.com  ")).toBe("http://example.com");
    expect(normalizeLinkTarget("mailto:a@b.com")).toBe("mailto:a@b.com");
    expect(normalizeLinkTarget("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkTarget("JaVaScRiPt:alert(1)")).toBeNull();
    expect(normalizeLinkTarget("data:text/html,hola")).toBeNull();
    expect(normalizeLinkTarget("file:///etc/passwd")).toBeNull();
    expect(normalizeLinkTarget("vbscript:msgbox(1)")).toBeNull();
    expect(normalizeLinkTarget("/relativa")).toBeNull();
    expect(normalizeLinkTarget("https://exa\nmple.com")).toBeNull();
    expect(normalizeLinkTarget("")).toBeNull();
    expect(normalizeLinkTarget(null)).toBeNull();
  });

  it("drops unsafe links on hydrate, markdown parse and DOM rendering while keeping text", () => {
    const parsed = hydrateDocJson(JSON.stringify({
      version: 3,
      title: "Links",
      blocks: [{
        id: "b1",
        type: "paragraph",
        children: [text("malo", "javascript:alert(1)"), text(" bien", "https://example.com")],
      }],
    }), null);
    const runs = parsed.blocks[0].children;
    expect(runs[0].link).toBeNull();
    expect(runs[0].text).toBe("malo");
    expect(runs[1].link).toBe("https://example.com");

    const mdBlocks = parseMarkdownToBlocks("[malo](javascript:alert) [mail](mailto:a@b.com)\n");
    expect(mdBlocks[0].children.map((run) => run.link)).toEqual([null, "mailto:a@b.com"]);
    expect(mdBlocks[0].children.map((run) => run.text).join("")).toBe("malo mail");

    const doc = document.implementation.createHTMLDocument("");
    const holder = doc.createElement("p");
    appendRuns(holder, [text("malo", "javascript:alert(1)"), text(" bien", "https://example.com")]);
    expect(holder.querySelector('a[href^="javascript"]')).toBeNull();
    expect(holder.querySelector("a").getAttribute("href")).toBe("https://example.com");
    expect(holder.textContent).toBe("malo bien");
    const block = renderBlock(doc, { id: "b1", type: "paragraph", children: [text("malo", "data:text/html,x")] }, "note");
    expect(block.querySelector("a")).toBeNull();
    expect(block.textContent).toBe("malo");

    const source = doc.createElement("p");
    source.innerHTML = '<a href="javascript:alert(1)">malo</a><a href="https://example.com">bien</a>';
    const foreign = runsOf(source, { foreign: true });
    expect(foreign[0].link).toBeNull();
    expect(foreign[0].text).toContain("malo");
    expect(foreign.some((run) => run.link === "https://example.com")).toBe(true);
  });

  it("drops non-allowlisted targets in applyLink and keeps the text", () => {
    const root = document.createElement("div");
    root.contentEditable = "true";
    document.body.replaceChildren(root);
    const controller = createEditorController({
      root,
      t: (value) => value,
      limits: limits(),
      thresholdWarnings: () => [],
      confirmThresholds: async () => true,
      mediaDataFor: async () => ({ url: "blob:x", dims: { width: 0, height: 0 } }),
      stageFile: async () => ({ stagedName: "s", sizeBytes: 0, dims: { width: 0, height: 0 } }),
      pickFiles: async () => [],
      readClipboardImage: async () => null,
      readText: async () => "",
    });
    controller.load({
      title: "Links",
      blocks: [{
        id: "b1",
        type: "paragraph",
        children: [text("enlace", "https://example.com")],
      }],
    });
    const anchor = root.querySelector("a");
    expect(anchor).toBeTruthy();
    const range = document.createRange();
    range.setStart(anchor.firstChild, 0);
    range.setEnd(anchor.firstChild, anchor.firstChild.length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    root.focus();
    controller.openLinkBar();
    controller.setLinkUrl("javascript:alert(1)");
    controller.applyLink();
    expect(root.querySelector("a")).toBeNull();
    expect(root.textContent).toBe("enlace");

    const paragraph = root.querySelector("p");
    const collapsed = document.createRange();
    collapsed.setStart(paragraph.firstChild, paragraph.firstChild.length);
    collapsed.collapse(true);
    selection.removeAllRanges();
    selection.addRange(collapsed);
    root.focus();
    controller.openLinkBar();
    controller.setLinkUrl("https://example.org");
    controller.applyLink();
    expect(root.querySelector("a")?.getAttribute("href")).toBe("https://example.org");
    controller.destroy();
  });
});
