// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockTypeOf } from "@/editor/dom.ts";
import { createEditorController } from "@/editor/controller.ts";
import { pointAt } from "@/editor/selection.ts";

const text = (value) => ({ type: "text", text: value });
const paragraph = (value = "") => ({
  id: "b1",
  type: "paragraph",
  children: value ? [text(value)] : [],
});

function placeCaret(node, offset = 0) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertAtSelection(value) {
  const selection = window.getSelection();
  const node = selection.anchorNode;
  const offset = selection.anchorOffset;
  if (node.nodeType === 3) {
    node.insertData(offset, value);
    placeCaret(node, offset + value.length);
    return;
  }
  const textNode = node.ownerDocument.createTextNode(value);
  node.insertBefore(textNode, node.childNodes[offset] ?? null);
  placeCaret(textNode, value.length);
}

function replaceSelectionWith(value) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!range.collapsed) {
    const { startContainer, startOffset } = range;
    range.deleteContents();
    const collapsed = startContainer.ownerDocument.createRange();
    collapsed.setStart(startContainer, startOffset);
    collapsed.collapse(true);
    selection.removeAllRanges();
    selection.addRange(collapsed);
  }
  insertAtSelection(value);
}

function insertLineBreak() {
  const selection = window.getSelection();
  const range = selection.getRangeAt(0);
  const br = range.startContainer.ownerDocument.createElement("br");
  range.insertNode(br);
  const after = range.startContainer.ownerDocument.createTextNode("\u200b");
  br.after(after);
  placeCaret(after, 1);
}

let originalExecCommand;
let execCalls;
let activeController = null;

beforeEach(() => {
  execCalls = [];
  originalExecCommand = document.execCommand;
  document.execCommand = vi.fn((command, showUi, value) => {
    execCalls.push({ command, showUi, value });
    if (command === "insertText") {
      const data = String(value ?? "");
      const before = new InputEvent("beforeinput", {
        inputType: "insertText",
        data,
        bubbles: true,
        cancelable: true,
      });
      activeController?.onBeforeInput(before);
      if (!before.defaultPrevented) {
        replaceSelectionWith(data);
        activeController?.onInput(new InputEvent("input", { inputType: "insertText", data, bubbles: true }));
      }
      return true;
    }
    if (command === "insertLineBreak") {
      const before = new InputEvent("beforeinput", {
        inputType: "insertLineBreak",
        bubbles: true,
        cancelable: true,
      });
      activeController?.onBeforeInput(before);
      if (!before.defaultPrevented) {
        insertLineBreak();
        activeController?.onInput(new InputEvent("input", { inputType: "insertLineBreak", bubbles: true }));
      }
      return true;
    }
    return true;
  });
});

afterEach(() => {
  activeController = null;
  if (originalExecCommand === undefined) delete document.execCommand;
  else document.execCommand = originalExecCommand;
  document.body.replaceChildren();
});

function createHarness({
  blocks = [paragraph("abc")],
  limits = { maxTextChars: 1000 },
  thresholdWarnings = () => [],
  confirmThresholds = () => Promise.resolve(true),
} = {}) {
  const root = document.createElement("div");
  root.contentEditable = "true";
  document.body.replaceChildren(root);
  root.focus();
  const labels = [];
  const warningsCalls = [];
  const confirmCalls = [];
  const previews = [];
  const controller = createEditorController({
    root,
    token: "test",
    t: (value) => value,
    limits,
    thresholdWarnings: (before, after) => {
      warningsCalls.push({ before, after });
      return thresholdWarnings(before, after);
    },
    confirmThresholds: (warnings) => {
      confirmCalls.push(warnings);
      return confirmThresholds(warnings);
    },
    mediaDataFor: async () => ({ url: null, dims: { width: 0, height: 0 } }),
    stageFile: async () => {
      throw new Error("unused stageFile");
    },
    pickFiles: async () => [],
    readClipboardImage: async () => null,
    readText: async () => "",
    onChange: (label) => labels.push(label),
    onPreview: (preview) => previews.push(preview),
    onNotice: () => {},
  });
  activeController = controller;
  controller.load({ title: "Test", blocks });
  return { root, controller, labels, warningsCalls, confirmCalls, previews };
}

function typeText(controller, value) {
  for (const data of value) {
    const before = new InputEvent("beforeinput", {
      inputType: "insertText",
      data,
      bubbles: true,
      cancelable: true,
    });
    controller.onBeforeInput(before);
    if (before.defaultPrevented) continue;
    insertAtSelection(data);
    const input = new InputEvent("input", { inputType: "insertText", data, bubbles: true });
    controller.onInput(input);
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const blockText = (block) => (block.children ?? []).map((run) => run.text ?? "").join("");
const insertAt = (value, offset, text) => value.slice(0, offset) + text + value.slice(offset);

function codeHarness(html, extra = null) {
  const harness = createHarness({ blocks: [paragraph("base")] });
  harness.root.innerHTML = html;
  const pre = harness.root.querySelector("pre");
  if (extra) pre.dataset.extra = JSON.stringify(extra);
  return { harness, pre };
}

function placePreCaret(pre, rawOffset) {
  const [node, offset] = pointAt(pre, rawOffset);
  placeCaret(node, offset);
}

function selectPreRange(pre, start, end) {
  const [sn, so] = pointAt(pre, start);
  const [en, eo] = pointAt(pre, end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.setBaseAndExtent(sn, so, en, eo);
}

async function pressEnter(harness) {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  harness.controller.onKeyDown(event);
  await flush();
  return event;
}

async function pasteInto(harness, plain, html = "") {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  event.clipboardData = {
    items: [],
    files: [],
    getData(type) {
      if (type === "text/plain") return plain;
      if (type === "text/html") return html;
      return "";
    },
  };
  await harness.controller.onPaste(event);
}

const CODE_SHAPES = [
  { name: "text", html: "x\ny", logical: "x\ny", logicalOffset: (raw) => raw },
  { name: "br", html: "x<br>y", logical: "x\ny", logicalOffset: (raw) => raw },
  { name: "brbr", html: "x<br><br>", logical: "x\n", logicalOffset: (raw) => Math.min(raw, 2) },
];

describe("block tools through the controller", () => {
  it("converts block markdown triggers while typing", () => {
    const cases = [
      ["# ", "heading"],
      ["- ", "bullet"],
      ["1. ", "numbered"],
      ["> ", "quote"],
      ["[ ] ", "check"],
    ];
    for (const [trigger, expected] of cases) {
      const harness = createHarness({ blocks: [paragraph("abc")] });
      const p = harness.root.querySelector("p");
      placeCaret(p.firstChild, 0);
      typeText(harness.controller, trigger);
      const block = harness.root.firstElementChild;
      expect(blockTypeOf(block), trigger).toBe(expected);
      expect(block.textContent.replace(/\u200b/g, ""), trigger).toBe("abc");
    }
    const heading = createHarness({ blocks: [paragraph("abc")] });
    placeCaret(heading.root.querySelector("p").firstChild, 0);
    typeText(heading.controller, "# ");
    expect(heading.root.firstElementChild.tagName).toBe("H1");
  });

  it("turns **a** into bold in a paragraph", () => {
    const harness = createHarness({ blocks: [paragraph("x")] });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, p.firstChild.data.length);
    typeText(harness.controller, "**a**");
    const strong = harness.root.querySelector("p strong");
    expect(strong?.textContent).toBe("a");
    expect(harness.root.firstElementChild.textContent).not.toContain("**");
  });

  it("does not convert markdown inside a code block", () => {
    const harness = createHarness({
      blocks: [{ id: "b1", type: "codeblock", children: [text("x")] }],
    });
    const pre = harness.root.querySelector("pre");
    placeCaret(pre.firstChild, 0);
    typeText(harness.controller, "# ");
    expect(harness.root.firstElementChild.tagName).toBe("PRE");
    expect(harness.root.firstElementChild.textContent).toBe("# x");

    placeCaret(pre.firstChild, pre.firstChild.data.length);
    typeText(harness.controller, "**a**");
    expect(harness.root.firstElementChild.tagName).toBe("PRE");
    expect(harness.root.querySelector("strong")).toBeNull();
    expect(harness.root.firstElementChild.textContent).toBe("# x**a**");
  });

  it("reads <br> as newlines when serializing code blocks", () => {
    const harness = createHarness({ blocks: [paragraph("base")] });
    harness.root.innerHTML = [
      "<pre>x<br>y</pre>",
      "<pre>plano\nlinea</pre>",
      "<pre>l1\n<br>l2</pre>",
      "<pre>a<br><br></pre>",
      "<pre>a\u200b<br>\u200bb</pre>",
      "<pre><br></pre>",
    ].join("");
    const code = harness.controller.blocks().filter((block) => block.type === "codeblock");
    const texts = code.map((block) => (block.children ?? []).map((run) => run.text ?? "").join(""));
    expect(texts).toEqual(["x\ny", "plano\nlinea", "l1\n\nl2", "a\n", "a\nb", ""]);
  });

  it.each(["x\n", "x\n\n", "\n", "x"])("keeps the last line breaks of a code block when it is opened: %j", (value) => {
    const harness = createHarness({ blocks: [{ id: "b1", type: "codeblock", children: [text(value)] }] });
    const [code] = harness.controller.blocks();
    expect(code.children.map((run) => run.text).join("")).toBe(value);
  });

  it("keeps line breaks when converting a code block to a paragraph", () => {
    const harness = createHarness({
      blocks: [{ id: "b1", type: "codeblock", children: [text("x\ny")] }],
    });
    const pre = harness.root.querySelector("pre");
    pre.innerHTML = "x<br>y";
    placeCaret(pre.firstChild, 0);
    harness.controller.setBlockType("paragraph");
    expect(harness.root.firstElementChild.tagName).toBe("P");
    const paragraphBlock = harness.controller.blocks()[0];
    expect(paragraphBlock.children.map((run) => run.text ?? "").join("")).toBe("x\ny");
  });

  it("inserts a newline at every caret offset in text, <br> and trailing-<br> code blocks", async () => {
    for (const shape of CODE_SHAPES) {
      for (const rawOffset of [0, 1, 2, 3]) {
        const { harness, pre } = codeHarness(`<pre data-id="b1">${shape.html}</pre>`);
        placePreCaret(pre, rawOffset);
        const event = await pressEnter(harness);
        const blocks = harness.controller.blocks();
        const label = `${shape.name}@${rawOffset}`;
        const logicalOffset = shape.logicalOffset(rawOffset);
        const exits = logicalOffset === shape.logical.length && shape.logical.endsWith("\n");
        expect(event.defaultPrevented, label).toBe(true);
        expect(blocks, label).toHaveLength(exits ? 2 : 1);
        expect(blockText(blocks[0]), label).toBe(
          exits ? shape.logical.replace(/\n$/, "") : insertAt(shape.logical, logicalOffset, "\n"),
        );
        expect(blocks[0].id, label).toBe("b1");
        expect(pre.dataset.id, label).toBe("b1");
      }
    }
    expect(execCalls).toEqual([]);
  });

  it("leaves a code block on a second Enter at the end and keeps id, extra and one undo step per Enter", async () => {
    const extra = { paste: true, future: 1 };
    const { harness, pre } = codeHarness('<pre data-id="b1">x</pre>', extra);
    placePreCaret(pre, 1);
    await pressEnter(harness);
    let blocks = harness.controller.blocks();
    expect(blocks).toHaveLength(1);
    expect(blockText(blocks[0])).toBe("x\n");

    await pressEnter(harness);
    blocks = harness.controller.blocks();
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe("codeblock");
    expect(blockText(blocks[0])).toBe("x");
    expect(blocks[0].id).toBe("b1");
    expect(blocks[0].extra).toEqual(extra);
    expect(blocks[1].type).toBe("paragraph");
    expect(harness.root.querySelector("pre")).toBe(pre);
    expect(pre.dataset.id).toBe("b1");
    expect(pre.dataset.extra).toBe(JSON.stringify(extra));

    harness.controller.undo();
    blocks = harness.controller.blocks();
    expect(blocks).toHaveLength(1);
    expect(blockText(blocks[0])).toBe("x\n");
    expect(harness.controller.getState().canUndo).toBe(true);
    harness.controller.undo();
    expect(blockText(harness.controller.blocks()[0])).toBe("x");
    expect(harness.controller.getState().canUndo).toBe(false);
  });

  it("removes only one empty trailing line when leaving a code block with blank lines", async () => {
    for (const rawOffset of [3, 4]) {
      const { harness, pre } = codeHarness("<pre data-id=\"b1\">a\n\n\n</pre>");
      placePreCaret(pre, rawOffset);
      await pressEnter(harness);
      const blocks = harness.controller.blocks();
      expect(blocks, `offset ${rawOffset}`).toHaveLength(2);
      expect(blockText(blocks[0]), `offset ${rawOffset}`).toBe("a\n");
      expect(blocks[0].id).toBe("b1");
    }
    expect(execCalls).toEqual([]);
  });

  it("replaces a selected range inside a code block on Enter and paste", async () => {
    const enterCase = codeHarness("<pre data-id=\"b1\">x<br>y</pre>");
    placePreCaret(enterCase.pre, 0);
    selectPreRange(enterCase.pre, 0, 2);
    await pressEnter(enterCase.harness);
    expect(blockText(enterCase.harness.controller.blocks()[0])).toBe("\ny");

    const pasteCase = codeHarness("<pre data-id=\"b1\">x<br>y</pre>");
    placePreCaret(pasteCase.pre, 0);
    selectPreRange(pasteCase.pre, 0, 2);
    await pasteInto(pasteCase.harness, "A\nB");
    expect(blockText(pasteCase.harness.controller.blocks()[0])).toBe("A\nBy");

    const wholeCase = codeHarness("<pre data-id=\"b1\">x<br>y</pre>");
    placePreCaret(wholeCase.pre, 0);
    selectPreRange(wholeCase.pre, 0, 3);
    await pasteInto(wholeCase.harness, "Z");
    expect(blockText(wholeCase.harness.controller.blocks()[0])).toBe("Z");
    expect(execCalls).toEqual([]);
  });

  it("pastes multi-line text at every caret offset in text, <br> and trailing-<br> code blocks", async () => {
    for (const shape of CODE_SHAPES) {
      for (const rawOffset of [0, 1, 2, 3]) {
        const { harness, pre } = codeHarness(`<pre data-id="b1">${shape.html}</pre>`);
        placePreCaret(pre, rawOffset);
        await pasteInto(harness, "A\nB");
        const blocks = harness.controller.blocks();
        const label = `${shape.name}@${rawOffset}`;
        expect(blocks, label).toHaveLength(1);
        expect(blockText(blocks[0]), label).toBe(insertAt(shape.logical, shape.logicalOffset(rawOffset), "A\nB"));
        expect(blocks[0].id, label).toBe("b1");
      }
    }
    expect(execCalls).toEqual([]);
  });

  it("pastes with a forward or backward cross-block selection at the start of the range", async () => {
    const forward = createHarness({
      blocks: [
        { id: "b1", type: "codeblock", children: [text("cd\nef")] },
        { id: "b2", type: "paragraph", children: [text("gh")] },
      ],
    });
    const pre1 = forward.root.querySelector("pre");
    const p1 = forward.root.querySelector("p");
    const [ps, pso] = pointAt(pre1, 1);
    const [pe, peo] = pointAt(p1, 1);
    window.getSelection().removeAllRanges();
    window.getSelection().setBaseAndExtent(ps, pso, pe, peo);
    await pasteInto(forward, "Z");
    let blocks = forward.controller.blocks();
    expect(blocks).toHaveLength(2);
    expect(blockText(blocks[0])).toBe("cZ");
    expect(blockText(blocks[1])).toBe("h");
    expect(forward.labels).toEqual(["Pegar"]);
    forward.controller.undo();
    expect(blockText(forward.controller.blocks()[0])).toBe("cd\nef");
    expect(forward.controller.getState().canUndo).toBe(false);

    const backward = createHarness({
      blocks: [
        { id: "b1", type: "paragraph", children: [text("ab")] },
        { id: "b2", type: "codeblock", children: [text("cd\nef")] },
      ],
    });
    const p2 = backward.root.querySelector("p");
    const pre2 = backward.root.querySelector("pre");
    const [bs, bso] = pointAt(pre2, 2);
    const [be, beo] = pointAt(p2, 1);
    window.getSelection().removeAllRanges();
    window.getSelection().setBaseAndExtent(bs, bso, be, beo);
    await pasteInto(backward, "Z");
    blocks = backward.controller.blocks();
    expect(blocks).toHaveLength(2);
    expect(blockText(blocks[0])).toBe("aZ");
    expect(blockText(blocks[1])).toBe("\nef");
    expect(backward.labels).toEqual(["Pegar"]);

    for (const [plain, expected] of [
      ["1\n2", [["paragraph", "a1 2"], ["codeblock", "\nef"]]],
      ["1\n\n2", [["paragraph", "a"], ["paragraph", "1"], ["paragraph", "2"], ["codeblock", "\nef"]]],
    ]) {
      const multi = createHarness({
        blocks: [
          { id: "b1", type: "paragraph", children: [text("ab")] },
          { id: "b2", type: "codeblock", children: [text("cd\nef")] },
        ],
      });
      const [as, aso] = pointAt(multi.root.querySelector("pre"), 2);
      const [fs, fso] = pointAt(multi.root.querySelector("p"), 1);
      window.getSelection().removeAllRanges();
      window.getSelection().setBaseAndExtent(as, aso, fs, fso);
      await pasteInto(multi, plain);
      expect(multi.controller.blocks().map((block) => [block.type, blockText(block)])).toEqual(expected);
    }
  });

  it("handles forward and backward cross-block selections on Enter", async () => {
    const forward = createHarness({
      blocks: [
        { id: "b1", type: "codeblock", children: [text("cd\nef")] },
        { id: "b2", type: "paragraph", children: [text("gh")] },
      ],
    });
    const pre1 = forward.root.querySelector("pre");
    const p1 = forward.root.querySelector("p");
    const [fs, fso] = pointAt(pre1, 1);
    const [fe, feo] = pointAt(p1, 1);
    window.getSelection().removeAllRanges();
    window.getSelection().setBaseAndExtent(fs, fso, fe, feo);
    await pressEnter(forward);
    let blocks = forward.controller.blocks();
    expect(blocks).toHaveLength(2);
    expect(blockText(blocks[0])).toBe("c\n");
    expect(blockText(blocks[1])).toBe("h");
    expect(forward.root.querySelector("pre").dataset.id).toBe("b1");
    expect(execCalls).toEqual([]);

    const backward = createHarness({
      blocks: [
        { id: "b1", type: "paragraph", children: [text("ab")] },
        { id: "b2", type: "codeblock", children: [text("cd\nef")] },
      ],
    });
    const p2 = backward.root.querySelector("p");
    const pre2 = backward.root.querySelector("pre");
    const [bs, bso] = pointAt(pre2, 2);
    const [be, beo] = pointAt(p2, 1);
    window.getSelection().removeAllRanges();
    window.getSelection().setBaseAndExtent(bs, bso, be, beo);
    await pressEnter(backward);
    blocks = backward.controller.blocks();
    expect(blocks.map((block) => [block.type, blockText(block)])).toEqual([
      ["paragraph", "a"], ["paragraph", ""], ["codeblock", "\nef"],
    ]);
    expect(backward.root.querySelector("pre").dataset.id).toBe("b2");
    expect(execCalls).toEqual([]);
    backward.controller.undo();
    expect(blockText(backward.controller.blocks()[0])).toBe("ab");
    expect(backward.controller.getState().canUndo).toBe(false);
  });

  it("keeps data-extra fields on a paste block while pasting and pressing Enter", async () => {
    const extra = { paste: true, future: 1 };
    const { harness, pre } = codeHarness('<pre data-id="b1">x</pre>', extra);
    placePreCaret(pre, 1);
    await pasteInto(harness, "A\nB");
    let blocks = harness.controller.blocks();
    expect(blockText(blocks[0])).toBe("xA\nB");
    expect(blocks[0].id).toBe("b1");
    expect(blocks[0].extra).toEqual(extra);
    expect(pre.dataset.extra).toBe(JSON.stringify(extra));

    await pressEnter(harness);
    blocks = harness.controller.blocks();
    expect(blocks).toHaveLength(1);
    expect(blockText(blocks[0])).toBe("xA\nB\n");
    expect(blocks[0].extra).toEqual(extra);
    expect(pre.dataset.id).toBe("b1");
    expect(pre.dataset.extra).toBe(JSON.stringify(extra));
  });

  it("auto-pairs delimiters and overtypes a closing delimiter", () => {
    const harness = createHarness({ blocks: [paragraph("a")] });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 1);
    typeText(harness.controller, "(");
    expect(p.textContent).toBe("a()");
    expect(window.getSelection().anchorOffset).toBe(2);
    typeText(harness.controller, ")");
    expect(p.textContent).toBe("a()");
    expect(window.getSelection().anchorOffset).toBe(3);
    typeText(harness.controller, "b");
    expect(p.textContent).toBe("a()b");
  });

  it("records one undo step and changes once for Shift+Enter when execCommand fires events", () => {
    const harness = createHarness({ blocks: [paragraph("uno")] });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, p.firstChild.data.length);
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onKeyDown(event);
    expect(event.defaultPrevented).toBe(true);
    expect(harness.labels).toEqual(["Salto"]);
    expect(harness.root.querySelector("br")).not.toBeNull();
    harness.controller.undo();
    expect(harness.controller.blocks()).toHaveLength(1);
    expect(blockText(harness.controller.blocks()[0])).toBe("uno");
    expect(harness.controller.getState().canUndo).toBe(false);
  });

  it("inserts a newline inside a code block without execCommand", async () => {
    const { harness, pre } = codeHarness('<pre data-id="b1">uno</pre>');
    placePreCaret(pre, 3);
    const event = await pressEnter(harness);
    expect(event.defaultPrevented).toBe(true);
    expect(execCalls).toEqual([]);
    expect(blockText(harness.controller.blocks()[0])).toBe("uno\n");
    expect(harness.root.children).toHaveLength(1);
    expect(harness.controller.blocks()[0].id).toBe("b1");
  });

  it("pasting a lone ( through execCommand does not auto-pair or double-record", async () => {
    const harness = createHarness({ blocks: [paragraph("x")] });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 1);
    await pasteInto(harness, "(");
    expect(harness.root.textContent).toBe("x(");
    expect(harness.labels).toEqual(["Pegar"]);
    harness.controller.undo();
    expect(blockText(harness.controller.blocks()[0])).toBe("x");
    expect(harness.controller.getState().canUndo).toBe(false);
  });

  it("pasting through execCommand skips live markdown", async () => {
    const harness = createHarness({ blocks: [paragraph("abc")] });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 0);
    await pasteInto(harness, "# ");
    expect(harness.root.firstElementChild.tagName).toBe("P");
    expect(blockText(harness.controller.blocks()[0])).toBe("# abc");
    expect(harness.labels).toEqual(["Pegar"]);
  });

  it("indents with two spaces on Tab in a paragraph and in code", () => {
    const paragraphHarness = createHarness({ blocks: [paragraph("uno")] });
    const p = paragraphHarness.root.querySelector("p");
    placeCaret(p.firstChild, 1);
    const paragraphTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    paragraphHarness.controller.onKeyDown(paragraphTab);
    expect(paragraphTab.defaultPrevented).toBe(true);
    expect(execCalls).toEqual([{ command: "insertText", showUi: false, value: "  " }]);
    expect(p.textContent).toBe("u  no");
    expect(paragraphHarness.labels).toContain("Escribir");

    execCalls.length = 0;
    const codeHarness = createHarness({
      blocks: [{ id: "b1", type: "codeblock", children: [text("x")] }],
    });
    const pre = codeHarness.root.querySelector("pre");
    placeCaret(pre.firstChild, 0);
    const codeTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    codeHarness.controller.onKeyDown(codeTab);
    expect(codeTab.defaultPrevented).toBe(true);
    expect(execCalls).toEqual([{ command: "insertText", showUi: false, value: "  " }]);
    expect(pre.textContent).toBe("  x");
    expect(codeHarness.labels).toContain("Sangría");
  });

  it("removes a closed paste block when backspacing at the start of the next paragraph", () => {
    const harness = createHarness({
      blocks: [
        {
          id: "b1",
          type: "codeblock",
          extra: { paste: true },
          children: [text("linea uno\nlinea dos")],
        },
        { id: "b2", type: "paragraph", children: [text("texto")] },
      ],
    });
    const pre = harness.root.querySelector("pre");
    expect(pre.dataset.extra).toBe('{"paste":true}');
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 0);
    const event = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
    harness.controller.onKeyDown(event);
    expect(event.defaultPrevented).toBe(true);
    expect(harness.root.querySelector("pre")).toBeNull();
    expect(harness.root.querySelector("p")?.textContent).toBe("texto");
    expect(harness.labels).toContain("Borrar");
  });

  it("asks once at the character threshold and inserts the text once after confirming", async () => {
    let resolveConfirm;
    const harness = createHarness({
      blocks: [paragraph("1234")],
      limits: { maxTextChars: 4 },
      thresholdWarnings: ({ chars }, after) => (after.chars > 4 ? ["Demasiado texto"] : []),
      confirmThresholds: () => new Promise((resolve) => {
        resolveConfirm = resolve;
      }),
    });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 2);

    const before = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "X",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(before);
    expect(before.defaultPrevented).toBe(true);
    expect(harness.confirmCalls).toEqual([["Demasiado texto"]]);
    expect(harness.root.textContent).toBe("1234");

    placeCaret(p.firstChild, 0);
    const blocked = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "Z",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(blocked);
    expect(blocked.defaultPrevented).toBe(true);
    expect(harness.confirmCalls).toHaveLength(1);
    expect(harness.root.textContent).toBe("1234");

    resolveConfirm(true);
    await flush();
    expect(harness.confirmCalls).toHaveLength(1);
    expect(harness.root.textContent).toBe("12X34");
    expect(harness.labels).toEqual(["Escribir"]);
    expect(execCalls).toHaveLength(1);

    const second = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "Y",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(second);
    expect(second.defaultPrevented).toBe(true);
    expect(harness.confirmCalls).toHaveLength(2);
    resolveConfirm(false);
    await flush();
    expect(harness.root.textContent).toBe("12X34");
  });

  it("pasting over the character threshold asks once when execCommand re-fires beforeinput", async () => {
    const harness = createHarness({
      blocks: [paragraph("1234")],
      limits: { maxTextChars: 4 },
      thresholdWarnings: ({ chars }, after) => (after.chars > chars ? ["Demasiado texto"] : []),
      confirmThresholds: () => Promise.resolve(true),
    });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 4);
    await pasteInto(harness, "X");
    expect(harness.confirmCalls).toHaveLength(1);
    expect(harness.root.textContent).toBe("1234X");
    expect(harness.labels).toEqual(["Pegar"]);
    harness.controller.undo();
    expect(blockText(harness.controller.blocks()[0])).toBe("1234");
    expect(harness.controller.getState().canUndo).toBe(false);
  });

  it("clears the pending threshold flag when confirmation rejects", async () => {
    const harness = createHarness({
      blocks: [paragraph("1234")],
      limits: { maxTextChars: 4 },
      thresholdWarnings: ({ chars }, after) => (after.chars > chars ? ["Demasiado texto"] : []),
      confirmThresholds: () => Promise.reject(new Error("fallo")),
    });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 4);
    const first = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "X",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(first);
    expect(first.defaultPrevented).toBe(true);
    await flush();
    expect(harness.confirmCalls).toHaveLength(1);
    expect(harness.root.textContent).toBe("1234");

    const second = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "Y",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(second);
    expect(second.defaultPrevented).toBe(true);
    expect(harness.confirmCalls).toHaveLength(2);
    await flush();
  });

  it("asks at the character threshold and inserts nothing when cancelled", async () => {
    let resolveConfirm;
    const harness = createHarness({
      blocks: [paragraph("1234")],
      limits: { maxTextChars: 4 },
      thresholdWarnings: ({ chars }, after) => (after.chars > 4 ? ["Demasiado texto"] : []),
      confirmThresholds: () => new Promise((resolve) => {
        resolveConfirm = resolve;
      }),
    });
    const p = harness.root.querySelector("p");
    placeCaret(p.firstChild, 4);
    const before = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "X",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(before);
    expect(before.defaultPrevented).toBe(true);
    expect(harness.confirmCalls).toEqual([["Demasiado texto"]]);
    resolveConfirm(false);
    await flush();
    expect(execCalls).toEqual([]);
    expect(harness.root.textContent).toBe("1234");

    const second = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "Y",
      bubbles: true,
      cancelable: true,
    });
    harness.controller.onBeforeInput(second);
    expect(harness.confirmCalls).toHaveLength(2);
    resolveConfirm(false);
    await flush();
    expect(harness.root.textContent).toBe("1234");
  });

  it("keeps the preview while the pointer moves from the chip to it", () => {
    vi.useFakeTimers();
    try {
      const { controller, root, previews } = createHarness({
        blocks: [{ id: "b1", type: "paragraph", children: [text("a")] }],
      });
      const chip = document.createElement("span");
      chip.className = "nchip";
      root.firstChild.append(chip);
      const leave = () => controller.onMouseOut({ target: chip, relatedTarget: root });
      leave();
      vi.advanceTimersByTime(100);
      controller.holdPreview();
      vi.advanceTimersByTime(1000);
      expect(previews).toEqual([]);
      controller.releasePreview();
      vi.advanceTimersByTime(150);
      expect(previews).toEqual([null]);
      leave();
      controller.destroy();
      vi.advanceTimersByTime(1000);
      expect(previews).toEqual([null]);
    } finally {
      vi.useRealTimers();
    }
  });
});
