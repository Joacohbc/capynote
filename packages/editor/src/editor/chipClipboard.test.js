// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initCore, limits } from "@/core.ts";
import { makeImageChip } from "@/document/runs.ts";
import { createEditorToken } from "@/editor/dom.ts";
import { createEditorController } from "@/editor/controller.ts";

const wasmBytes = readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));
const FOREIGN = "Las imágenes de otra nota no se pueden pegar";
const mounted = [];

beforeAll(async () => {
  await initCore(wasmBytes);
});

afterEach(() => {
  while (mounted.length) mounted.pop().destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const text = (value) => ({ type: "text", text: value });
const chip = (id, extra = {}) => ({
  ...makeImageChip({ assetName: `${id}.png`, stagedName: `load-0-${id}`, relPath: `load-0-${id}`, width: 10, height: 10, sizeBytes: 100, ...extra }),
  id,
});
const block = (id, type, children, extra = {}) => ({ id, type, children, ...extra });

function mountController(blocks, { token = createEditorToken(), thresholds = () => [], confirm = async () => true, readOnly = false, stageFile = async () => ({}) } = {}) {
  const root = document.createElement("div");
  root.contentEditable = "true";
  document.body.append(root);
  const notices = [];
  const changes = [];
  const confirms = [];
  const controller = createEditorController({
    root, token, readOnly,
    t: (value) => value,
    limits: limits(),
    thresholdWarnings: thresholds,
    confirmThresholds: async (warnings) => { confirms.push(warnings); return confirm(warnings); },
    mediaDataFor: async () => ({ url: "blob:x", dims: { width: 10, height: 10 } }),
    stageFile,
    pickFiles: async () => [],
    onChange: (label) => changes.push(label),
    onNotice: (message) => notices.push(message),
  });
  controller.load({ title: "T", blocks });
  mounted.push(controller);
  return { root, controller, notices, changes, confirms };
}

const select = (from, start, to, end) => window.getSelection().setBaseAndExtent(from, start, to, end);
const selectAll = ({ root }) => select(root.firstChild, 0, root.lastChild, root.lastChild.childNodes.length);
const chipEl = (host, id) => host.root.querySelector(`.nchip[data-node-id="${id}"]`);
const selectNode = (el) => {
  const index = [...el.parentNode.childNodes].indexOf(el);
  select(el.parentNode, index, el.parentNode, index + 1);
};
const caretAtEnd = (el) => select(el, el.childNodes.length, el, el.childNodes.length);

function clipboardEvent(data = {}) {
  const store = { ...data };
  return {
    prevented: false,
    preventDefault() { this.prevented = true; },
    clipboardData: { items: [], files: [], getData: (type) => store[type] ?? "", setData: (type, value) => { store[type] = value; } },
    store,
  };
}
function take(host, action) {
  const event = clipboardEvent();
  host.controller[action](event);
  return event.store;
}
const paste = (host, data) => host.controller.onPaste(clipboardEvent(data));

const runs = (children) => (children ?? []).map((run) => (run.type === "chip" ? `[${run.id}:${run.image.stagedName}]` : run.text)).join("");
const model = (host) => host.controller.blocks().map((b) => [b.type, b.rows ? b.rows.map((row) => row.map(runs)) : runs(b.children)]);
const chips = (host) => host.controller.blocks().flatMap((b) => (b.rows ? b.rows.flat(2) : b.children ?? [])).filter((run) => run.type === "chip");

describe("copy, cut and paste chips", () => {
  it("duplicates a single selected chip with a new id and every field", async () => {
    const files = [{ archivePath: "assets/x", assetName: "x", stagedName: "load-9-x", stagedSize: 5 }];
    const host = mountController([block("p", "paragraph", [text("a"), chip("c1", { files, extra: { future: 1 } })])]);
    selectNode(chipEl(host, "c1"));
    const data = take(host, "onCopy");
    caretAtEnd(host.root.firstChild);
    await paste(host, data);
    const [first, second, ...others] = chips(host);
    expect(others).toEqual([]);
    expect(first.id).toBe("c1");
    expect(second.id).not.toBe("c1");
    expect(second.image).toEqual(first.image);
    expect(second.image.files).toEqual(files);
    expect(second.image.extra).toEqual({ future: 1 });
    expect(chipEl(host, second.id).dataset.kind).toBe("Imagen");
  });

  it("cuts a chip in one undo step and pastes it back with its id", async () => {
    const host = mountController([block("p", "paragraph", [text("a"), chip("c1"), text("b")]), block("q", "paragraph", [text("z")])]);
    selectNode(chipEl(host, "c1"));
    const data = take(host, "onCut");
    expect(model(host)).toEqual([["paragraph", "ab"], ["paragraph", "z"]]);
    expect(host.changes).toEqual(["Cortar selección"]);
    host.controller.undo();
    expect(model(host)[0]).toEqual(["paragraph", "a[c1:load-0-c1]b"]);
    expect(host.controller.getState().canUndo).toBe(false);
    host.controller.redo();
    caretAtEnd(host.root.lastChild);
    await paste(host, data);
    expect(model(host)).toEqual([["paragraph", "ab"], ["paragraph", "z[c1:load-0-c1]"]]);
  });

  it("keeps structure, pasted text blocks, tables and unknown fields across a long selection", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `linea ${i}`).join("\n");
    const host = mountController([
      block("h", "heading", [text("Titulo")], { level: 2 }),
      block("k", "codeblock", [text(long)], { extra: { paste: true, future: 7 } }),
      { id: "t", type: "table", rows: [[[text("a"), chip("c1")], [text("b")]]] },
      block("l", "bullet", [text("x  y"), chip("c2")]),
    ]);
    const before = host.controller.blocks();
    selectAll(host);
    const data = take(host, "onCopy");
    expect(data["text/plain"]).toContain("## Titulo");
    host.controller.load({ title: "T", blocks: [block("e", "paragraph", [])] });
    select(host.root.firstChild, 0, host.root.firstChild, 0);
    await paste(host, data);
    const strip = ({ id: _id, ...rest }) => rest;
    expect(host.controller.blocks().map(strip)).toEqual(before.map(strip));
    const ids = host.controller.blocks().map((b) => b.id);
    expect(new Set(ids).size).toBe(4);
  });

  it("copies from a table cell and pastes inside another one", async () => {
    const host = mountController([{ id: "t", type: "table", rows: [[[chip("c1")], [text("b")]]] }]);
    selectNode(chipEl(host, "c1"));
    const data = take(host, "onCut");
    caretAtEnd(host.root.querySelectorAll("td")[1].firstChild);
    select(host.root.querySelectorAll("td")[1].firstChild, 1, host.root.querySelectorAll("td")[1].firstChild, 1);
    await paste(host, data);
    expect(model(host)).toEqual([["table", [["", "b[c1:load-0-c1]"]]]]);
  });

  it("never resolves chips from another note, warns and pastes the rest", async () => {
    const source = mountController([block("p", "paragraph", [text("hola "), chip("c1")]), block("q", "paragraph", [text("fin")])]);
    selectAll(source);
    const data = take(source, "onCopy");
    const target = mountController([block("p", "paragraph", [chip("c1")]), block("e", "paragraph", [])]);
    select(target.root.lastChild, 0, target.root.lastChild, 0);
    await paste(target, data);
    expect(target.notices).toEqual([FOREIGN]);
    expect(chips(target)).toHaveLength(1);
    expect(model(target)).toEqual([["paragraph", "[c1:load-0-c1]"], ["paragraph", "hola "], ["paragraph", "fin"]]);

    selectNode(chipEl(source, "c1"));
    const onlyChip = take(source, "onCopy");
    target.changes.length = 0;
    await paste(target, onlyChip);
    expect(target.notices).toEqual([FOREIGN, FOREIGN]);
    expect(target.changes).toEqual([]);
  });

  it("rejects chips forged by external HTML", async () => {
    const host = mountController([block("p", "paragraph", [chip("c1")])]);
    caretAtEnd(host.root.firstChild);
    const forged = '<span class="nchip" data-token="note" data-staged="load-0-c1" data-asset="x.png"></span>';
    await paste(host, { "text/html": `<p>hola ${forged}</p>`, "text/plain": "hola" });
    await paste(host, { "text/html": `<div data-carpinote-clip="note"><p>dos ${forged}</p></div>`, "text/plain": "dos" });
    expect(chips(host)).toHaveLength(1);
    expect(host.root.textContent).toContain("hola");
    expect(host.root.textContent).toContain("dos");
  });

  it("asks once for attachments, without counting bytes the note already has", async () => {
    const calls = [];
    const host = mountController([block("p", "paragraph", [chip("c1")])], {
      thresholds: (from, to) => {
        if (!("attachments" in to)) return [];
        calls.push({ from, to });
        return ["Adjuntos"];
      },
      confirm: async () => false,
    });
    selectNode(chipEl(host, "c1"));
    const data = take(host, "onCopy");
    caretAtEnd(host.root.firstChild);
    await paste(host, data);
    expect(host.confirms).toEqual([["Adjuntos"]]);
    expect(calls).toEqual([{ from: { attachments: 1, totalBytes: 100 }, to: { attachments: 2, files: [], totalBytes: 100 } }]);
    expect(chips(host)).toHaveLength(1);
    expect(host.controller.getState().canUndo).toBe(false);
  });

  it.each(["onPaste", "onDrop"])("adds nothing when the note becomes read-only while it asks (%s)", async (action) => {
    let answer;
    const host = mountController([block("p", "paragraph", [text("hola")])], {
      thresholds: () => ["Texto"],
      confirm: () => new Promise((resolve) => { answer = resolve; }),
    });
    caretAtEnd(host.root.firstChild);
    const event = clipboardEvent({ "text/plain": "nuevo" });
    host.controller[action]({ ...event, preventDefault() {}, dataTransfer: event.clipboardData });
    await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
    host.controller.setReadOnly(true);
    answer(true);
    await new Promise((resolve) => setTimeout(resolve));
    expect(host.root.textContent).toBe("hola");
    expect(host.changes).toEqual([]);
  });

  it("does not put a pasted image in the note that replaced the first one while it was stored", async () => {
    let stored;
    const host = mountController([block("p", "paragraph", [text("uno")])], { stageFile: () => new Promise((resolve) => { stored = resolve; }) });
    caretAtEnd(host.root.firstChild);
    const event = clipboardEvent();
    event.clipboardData.files = [new File(["x"], "a.png", { type: "image/png" })];
    const pasting = host.controller.onPaste(event);
    await vi.waitFor(() => expect(stored).toBeTypeOf("function"));
    host.controller.load({ title: "T", blocks: [block("q", "paragraph", [text("dos")])] });
    stored({ stagedName: "s-a.png", sizeBytes: 1, assetName: "a.png" });
    await pasting;
    expect(host.root.querySelector(".nchip")).toBeNull();
    expect(host.root.textContent).toBe("dos");
  });

  it("only copies when cutting in read-only mode", () => {
    const host = mountController([block("p", "paragraph", [chip("c1")])], { readOnly: true });
    selectNode(chipEl(host, "c1"));
    expect(take(host, "onCut")["text/html"]).toContain("nchip");
    expect(chips(host)).toHaveLength(1);
    expect(host.changes).toEqual([]);
  });

  it("leaves copy and cut inside code to the browser and pastes only text into code", async () => {
    const host = mountController([block("k", "codeblock", [text("abc")]), block("p", "paragraph", [chip("c1")])]);
    const code = host.root.firstChild.firstChild;
    select(code, 0, code, 2);
    const event = clipboardEvent();
    host.controller.onCut(event);
    expect(event.prevented).toBe(false);
    expect(event.store).toEqual({});
    selectNode(chipEl(host, "c1"));
    const data = take(host, "onCopy");
    select(host.root.firstChild.firstChild, 3, host.root.firstChild.firstChild, 3);
    await paste(host, data);
    expect(model(host)[0]).toEqual(["codeblock", `abc${data["text/plain"]}`]);
  });
});

describe("chips and code blocks", () => {
  const ids = (children) => children.filter((run) => run.id).map((run) => run.id);

  it("moves the chips below when their paragraphs become code and undoes it", () => {
    const host = mountController([
      block("a", "paragraph", [text("uno "), chip("c1", { files: [{ assetName: "x.md", role: "source" }] }), text(" dos"), chip("c2")]),
      block("b", "paragraph", [text("tres")]),
      block("c", "paragraph", [text("fin")]),
    ]);
    const before = host.controller.blocks();
    select(host.root.firstChild.firstChild, 0, host.root.children[1].firstChild, 4);
    host.controller.setBlockType("codeblock");
    const blocks = host.controller.blocks();
    expect(blocks.map((b) => b.type)).toEqual(["codeblock", "paragraph", "codeblock", "paragraph"]);
    expect(blocks[0].children.map((run) => run.text)).toEqual(["uno  dos"]);
    expect(blocks[1].children).toEqual(before[0].children.filter((run) => run.id));
    host.controller.undo();
    expect(ids(host.controller.blocks()[0].children)).toEqual(["c1", "c2"]);
  });

  it("leaves the code blocks of the selection as they were", () => {
    const host = mountController([
      block("a", "codeblock", [text("x\n\n")]),
      block("b", "paragraph", [text("uno "), chip("c1"), text(" dos")]),
    ]);
    const paragraph = host.root.lastChild;
    select(host.root.firstChild.firstChild, 0, paragraph.lastChild, paragraph.lastChild.data.length - 1);
    host.controller.setBlockType("codeblock", 1, true);
    expect(host.controller.blocks().map((b) => b.children[0].id ?? b.children[0].text)).toEqual(["x\n\n", "uno  dos", "c1"]);
  });

  it("keeps the caret in its place when the chips before it move away", () => {
    const host = mountController([block("b", "paragraph", [text("uno "), chip("c1"), text(" dos")])]);
    const end = host.root.firstChild.lastChild;
    select(end, end.data.length - 1, end, end.data.length - 1);
    host.controller.setBlockType("codeblock", 1, true);
    const { focusNode, focusOffset } = window.getSelection();
    expect([focusNode.data, focusOffset]).toEqual(["uno  dos", 7]);
  });

  it.each([[true, 2], [false, 1]])("asks before the paragraph for the chips crosses a threshold (%s)", async (answer, count) => {
    const host = mountController([block("p", "paragraph", [text("a"), chip("c1")])], {
      thresholds: (from, to) => (to.blocks === 2 ? ["Bloques"] : []),
      confirm: async () => answer,
    });
    caretAtEnd(host.root.firstChild);
    host.controller.setBlockType("codeblock", 1, true);
    await new Promise((resolve) => setTimeout(resolve));
    expect(host.confirms).toEqual([["Bloques"]]);
    expect(host.controller.blocks()).toHaveLength(count);
  });

  it("keeps a chip that the engine joined into a code block", () => {
    const host = mountController([block("k", "codeblock", [text("abc")]), block("p", "paragraph", [chip("c1")])]);
    host.root.firstChild.append(chipEl(host, "c1"));
    host.root.lastChild.remove();
    const blocks = host.controller.blocks();
    expect(blocks.map((b) => b.type)).toEqual(["codeblock", "paragraph"]);
    expect(ids(blocks[1].children)).toEqual(["c1"]);
  });
});
