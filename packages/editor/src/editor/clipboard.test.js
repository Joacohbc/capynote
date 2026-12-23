// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initCore, limits } from "@/core.ts";
import { createEditorController } from "@/editor/controller.ts";
import { splitPlainLines } from "@/editor/clipboard.ts";

const wasmBytes = readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));
const EMPTY_NOTICE = "El portapapeles no tiene texto que se pueda pegar";
const FAILED_NOTICE = "No se pudo leer el portapapeles";

const controllers = [];
let previousExecCommand;

beforeAll(async () => {
  await initCore(wasmBytes);
});

beforeEach(() => {
  previousExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
  document.execCommand = vi.fn((command, _showUi, value) => {
    if (command !== "insertText") return false;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return false;
    // Browsers report their own insertText as input events; the editor must not treat it as typing.
    const active = controllers[controllers.length - 1];
    const init = { inputType: "insertText", data: String(value ?? ""), cancelable: true };
    const before = new InputEvent("beforeinput", init);
    active.onBeforeInput(before);
    if (before.defaultPrevented) return false;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(String(value ?? ""));
    range.insertNode(node);
    const after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    selection.removeAllRanges();
    selection.addRange(after);
    active.onInput(new InputEvent("input", init));
    return true;
  });
});

afterEach(() => {
  while (controllers.length) controllers.pop().destroy();
  document.body.replaceChildren();
  if (previousExecCommand) Object.defineProperty(document, "execCommand", previousExecCommand);
  else delete document.execCommand;
});

function textRun(text, marks = {}) {
  return {
    type: "text",
    text,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    link: null,
    ...marks,
  };
}

async function waitFor(predicate, message = "condition") {
  for (let i = 0; i < 100; i += 1) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${message}`);
}

const settle = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function selectText(node, start, end = start) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function pressPastePlain(controller) {
  controller.onKeyDown(new KeyboardEvent("keydown", {
    key: "V",
    code: "KeyV",
    ctrlKey: true,
    shiftKey: true,
    cancelable: true,
  }));
}

function mountController({
  blocks = [{ id: "b1", type: "paragraph", children: [textRun("hola")] }],
  readOnly = false,
  readText,
  thresholdWarnings = () => [],
  confirmThresholds = async () => true,
} = {}) {
  const root = document.createElement("div");
  root.contentEditable = "true";
  document.body.replaceChildren(root);
  const notices = [];
  const changes = [];
  const thresholdCalls = [];
  const confirmCalls = [];
  const controller = createEditorController({
    root,
    readOnly,
    t: (value) => value,
    limits: limits(),
    thresholdWarnings: (...args) => {
      thresholdCalls.push(args);
      return thresholdWarnings(...args);
    },
    confirmThresholds: async (warnings) => {
      confirmCalls.push(warnings);
      return confirmThresholds(warnings);
    },
    mediaDataFor: async () => ({ url: "blob:x", dims: { width: 0, height: 0 } }),
    stageFile: async () => ({ stagedName: "s", sizeBytes: 0, dims: { width: 0, height: 0 } }),
    pickFiles: async () => [],
    readClipboardImage: async () => null,
    ...(readText !== undefined ? { readText } : {}),
    onChange: (label) => changes.push(label),
    onNotice: (message) => notices.push(message),
  });
  controller.load({ title: "Test", blocks });
  controllers.push(controller);
  return { root, controller, notices, changes, thresholdCalls, confirmCalls };
}

describe("splitPlainLines", () => {
  it("normalizes newlines and keeps only non-empty lines", () => {
    expect(splitPlainLines("uno\r\n\r\n**dos**\rtres\n")).toEqual(["uno", "**dos**", "tres"]);
    expect(splitPlainLines("uno\n")).toEqual(["uno"]);
    expect(splitPlainLines(" \n\t\r\n")).toEqual([]);
    expect(splitPlainLines("   ")).toEqual(["   "]);
    expect(splitPlainLines("")).toEqual([]);
  });
});

describe("paste plain text", () => {
  it("inserts one line literally at the caret through insertText", async () => {
    const host = mountController({ readText: async () => "**a**" });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 4);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.querySelector("p").textContent === "hola**a**", "pasted line");
    expect(host.root.querySelectorAll("p")).toHaveLength(1);
    expect(host.root.querySelector("strong")).toBeNull();
    expect(document.execCommand).toHaveBeenCalledWith("insertText", false, "**a**");
    expect(host.changes.filter((label) => label === "Pegar")).toHaveLength(1);
  });

  it("treats a trailing newline after one line as a single line", async () => {
    const host = mountController({ readText: async () => "**a**\r\n" });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 4);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.querySelector("p").textContent === "hola**a**", "pasted trailing newline");
    expect(host.root.querySelectorAll("p")).toHaveLength(1);
    expect(host.root.querySelector("strong")).toBeNull();
  });

  it("pastes several lines as one literal paragraph per non-empty line", async () => {
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [] }],
      readText: async () => "uno\r\n\r\n**dos**\r",
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph, 0);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.children.length === 2, "two pasted paragraphs");
    const paragraphs = [...host.root.children];
    expect(paragraphs.map((el) => el.tagName)).toEqual(["P", "P"]);
    expect(paragraphs.map((el) => el.textContent)).toEqual(["uno", "**dos**"]);
    expect(host.root.querySelector("strong")).toBeNull();
    expect(host.root.querySelector("pre")).toBeNull();
    expect(host.changes.filter((label) => label === "Pegar")).toHaveLength(1);
  });

  it("pastes many lines as paragraphs instead of a collapsed paste block", async () => {
    const lines = Array.from({ length: 12 }, (_, index) => `linea ${index + 1} **literal**`);
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [] }],
      readText: async () => lines.join("\n"),
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph, 0);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.children.length === 12, "twelve paragraphs");
    expect(host.root.querySelector("pre")).toBeNull();
    expect(host.root.querySelector("strong")).toBeNull();
    expect([...host.root.children].map((el) => el.textContent)).toEqual(lines);
  });

  it("keeps newlines inside a code block", async () => {
    const host = mountController({
      blocks: [{ id: "b1", type: "codeblock", children: [textRun("inicio")] }],
      readText: async () => "a\r\nb\rc",
    });
    const pre = host.root.querySelector("pre");
    selectText(pre.firstChild, pre.firstChild.length);
    pressPastePlain(host.controller);
    await waitFor(() => pre.textContent === "inicioa\nb\nc", "pasted code");
    expect(host.root.children).toHaveLength(1);
    expect(host.controller.blocks()[0].children).toMatchObject([{ type: "text", text: "inicioa\nb\nc" }]);
  });

  it("keeps newlines inside inline code", async () => {
    const host = mountController({
      blocks: [{
        id: "b1",
        type: "paragraph",
        children: [textRun("base "), textRun("cod", { code: true })],
      }],
      readText: async () => "x\r\ny",
    });
    const code = host.root.querySelector("code");
    selectText(code.firstChild, code.firstChild.length);
    pressPastePlain(host.controller);
    await waitFor(() => code.textContent === "codxy", "pasted inline code");
    const [block, ...others] = host.controller.blocks();
    expect(others).toEqual([]);
    expect(block.children.map((run) => [run.text, Boolean(run.code)])).toEqual([["base ", false], ["codx\ny", true]]);
  });

  it("replaces the selection and one undo restores the previous state", async () => {
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("hola mundo")] }],
      readText: async () => "**texto**",
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 5, 10);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.querySelector("p").textContent === "hola **texto**", "selection replaced");
    expect(host.root.querySelector("strong")).toBeNull();
    expect(host.controller.getState().canUndo).toBe(true);
    host.controller.undo();
    expect(host.root.querySelector("p").textContent).toBe("hola mundo");
    expect(host.controller.getState().canUndo).toBe(false);
    expect(host.controller.getState().canRedo).toBe(true);
    expect(host.changes.filter((label) => label === "Pegar")).toHaveLength(1);
  });

  it("replaces the selection with several lines and one undo restores it", async () => {
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("antes despues")] }],
      readText: async () => "uno\ndos",
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 6, 13);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.children.length === 3, "multi-line selection replaced");
    expect([...host.root.children].map((el) => el.textContent)).toEqual(["antes ", "uno", "dos"]);
    expect(host.controller.getState().canUndo).toBe(true);
    host.controller.undo();
    expect(host.root.children).toHaveLength(1);
    expect(host.root.querySelector("p").textContent).toBe("antes despues");
    expect(host.controller.getState().canUndo).toBe(false);
  });

  it("notifies on empty, whitespace-only multiline, rejected and missing clipboard text", async () => {
    for (const [readText, notice] of [
      [async () => "", EMPTY_NOTICE],
      [async () => " \n\t\r\n", EMPTY_NOTICE],
      [async () => { throw new Error("permiso denegado"); }, FAILED_NOTICE],
      [undefined, FAILED_NOTICE],
    ]) {
      const host = mountController({
        blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
        ...(readText ? { readText } : {}),
      });
      const paragraph = host.root.querySelector("p");
      selectText(paragraph.firstChild, 4);
      pressPastePlain(host.controller);
      await waitFor(() => host.notices.length === 1, "empty clipboard notice");
      expect(host.notices).toEqual([notice]);
      expect(host.root.textContent).toBe("base");
      expect(host.controller.getState().canUndo).toBe(false);
      expect(host.changes).not.toContain("Pegar");
    }
  });

  it("inserts a single line of spaces", async () => {
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
      readText: async () => "   ",
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 4);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.querySelector("p").textContent === "base   ", "spaces inserted");
    expect(host.notices).toEqual([]);
    expect(host.controller.getState().canUndo).toBe(true);
    expect(host.changes).toContain("Pegar");
  });

  it("never reads the clipboard in read-only mode", async () => {
    const readText = vi.fn(async () => "pegado");
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
      readOnly: true,
      readText,
    });
    pressPastePlain(host.controller);
    await settle();
    expect(readText).not.toHaveBeenCalled();
    expect(host.root.textContent).toBe("base");
    expect(host.notices).toEqual([]);
    expect(host.changes).not.toContain("Pegar");
  });

  it("re-checks read-only after the async clipboard read", async () => {
    let resolveRead;
    let markStarted;
    const readStarted = new Promise((resolve) => { markStarted = resolve; });
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
      readText: () => {
        markStarted();
        return new Promise((resolve) => { resolveRead = resolve; });
      },
    });
    pressPastePlain(host.controller);
    await readStarted;
    host.controller.setReadOnly(true);
    resolveRead("pegado");
    await settle(20);
    expect(host.root.textContent).toBe("base");
    expect(host.controller.getState().canUndo).toBe(false);
    expect(host.notices).toEqual([]);
    expect(host.changes).not.toContain("Pegar");
  });

  it("asks once combining chars and blocks warnings and cancelling changes nothing", async () => {
    let duringConfirm = null;
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
      readText: async () => "uno\ndos\ntres",
      thresholdWarnings: (_from, to) => {
        if ("chars" in to) return ["Caracteres"];
        if ("blocks" in to) return ["Bloques"];
        return [];
      },
      confirmThresholds: async () => {
        duringConfirm = {
          canUndo: host.controller.getState().canUndo,
          text: host.root.textContent,
        };
        return false;
      },
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 4);
    pressPastePlain(host.controller);
    await waitFor(() => host.confirmCalls.length === 1, "threshold confirmation");
    await settle();
    expect(host.confirmCalls).toHaveLength(1);
    expect(host.confirmCalls[0]).toEqual(["Caracteres", "Bloques"]);
    expect(duringConfirm).toEqual({ canUndo: false, text: "base" });
    expect(host.root.textContent).toBe("base");
    expect(host.root.children).toHaveLength(1);
    expect(host.controller.getState().canUndo).toBe(false);
    expect(host.notices).toEqual([]);
    expect(host.changes).not.toContain("Pegar");
  });

  it("inserts and records once after confirming combined warnings", async () => {
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [] }],
      readText: async () => "uno\ndos\ntres",
      thresholdWarnings: (_from, to) => {
        if ("chars" in to) return ["Caracteres"];
        if ("blocks" in to) return ["Bloques"];
        return [];
      },
      confirmThresholds: async () => true,
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph, 0);
    pressPastePlain(host.controller);
    await waitFor(() => host.root.children.length === 3, "confirmed paragraphs");
    expect(host.confirmCalls).toHaveLength(1);
    expect(host.confirmCalls[0]).toEqual(["Caracteres", "Bloques"]);
    expect([...host.root.children].map((el) => el.textContent)).toEqual(["uno", "dos", "tres"]);
    expect(host.controller.getState().canUndo).toBe(true);
    host.controller.undo();
    expect(host.root.textContent).toBe("");
    expect(host.controller.getState().canUndo).toBe(false);
  });

  it("restores the saved caret after focus loss during the clipboard read", async () => {
    let resolveRead;
    let markStarted;
    const readStarted = new Promise((resolve) => { markStarted = resolve; });
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
      readText: () => {
        markStarted();
        return new Promise((resolve) => { resolveRead = resolve; });
      },
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 2);
    pressPastePlain(host.controller);
    await readStarted;
    const outside = document.createElement("div");
    outside.contentEditable = "true";
    outside.textContent = "otro";
    document.body.append(outside);
    outside.focus();
    selectText(outside.firstChild, 4);
    resolveRead("X");
    await waitFor(() => host.root.querySelector("p").textContent === "baXse", "inserted at saved caret");
    expect(host.changes).toContain("Pegar");
  });

  it("aborts without changes when the saved range is detached during the read", async () => {
    let resolveRead;
    let markStarted;
    const readStarted = new Promise((resolve) => { markStarted = resolve; });
    const host = mountController({
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("base")] }],
      readText: () => {
        markStarted();
        return new Promise((resolve) => { resolveRead = resolve; });
      },
    });
    const paragraph = host.root.querySelector("p");
    selectText(paragraph.firstChild, 4);
    pressPastePlain(host.controller);
    await readStarted;
    host.root.innerHTML = "<p>cambiada</p>";
    resolveRead("pegado");
    await settle(20);
    expect(host.root.textContent).toBe("cambiada");
    expect(host.controller.getState().canUndo).toBe(false);
    expect(host.notices).toEqual([]);
    expect(host.changes).not.toContain("Pegar");
  });

  const block = (id, type, value, extra = {}) => ({ id, type, children: value ? [textRun(value)] : [], ...extra });
  const model = (host) => host.controller.blocks().map((b) => [b.type, (b.children ?? []).map((run) => run.text).join("")]);
  const pasted = (host) => waitFor(() => host.changes.includes("Pegar"), "paste");

  it.each(["# ", "- ", "1. ", "> ", "(", "*"])("keeps %j literal, with one undo step and one question", async (value) => {
    const host = mountController({
      blocks: [block("b1", "paragraph", value === "*" ? "*foo" : "")],
      readText: async () => value,
      thresholdWarnings: (_from, to) => ("chars" in to ? ["Caracteres"] : []),
    });
    const paragraph = host.root.querySelector("p");
    if (value === "*") selectText(paragraph.firstChild, 4);
    else selectText(paragraph, 0);
    pressPastePlain(host.controller);
    await pasted(host);
    expect(model(host)).toEqual([["paragraph", value === "*" ? "*foo*" : value]]);
    expect(host.confirmCalls).toHaveLength(1);
    expect(host.changes).toEqual(["Pegar"]);
    host.controller.undo();
    expect(host.controller.getState().canUndo).toBe(false);
  });

  it.each(["reload", "undo", "destroy"])("aborts when the document changes by %s during the read", async (change) => {
    let resolveRead;
    const host = mountController({
      blocks: [block("b1", "paragraph", "base")],
      readText: () => new Promise((resolve) => { resolveRead = resolve; }),
    });
    if (change === "undo") host.controller.load({ title: "T", blocks: [block("b1", "paragraph", "base")] }, { recordUndo: true });
    const live = document.createRange();
    vi.spyOn(Range.prototype, "cloneRange").mockReturnValueOnce(live);
    selectText(host.root.querySelector("p").firstChild, 2);
    live.setStart(host.root.querySelector("p").firstChild, 2);
    pressPastePlain(host.controller);
    if (change === "reload") host.controller.load({ title: "T", blocks: [block("b2", "paragraph", "otra")] });
    else host.controller[change]();
    const expected = host.root.textContent;
    live.setStart(host.root, 0);
    live.collapse(true);
    host.changes.length = 0;
    resolveRead("pegado");
    await settle(20);
    expect(host.root.textContent).toBe(expected);
    expect(host.changes).not.toContain("Pegar");
    expect(host.notices).toEqual([]);
  });

  it.each(["reload", "read-only"])("aborts on %s during the confirmation", async (change) => {
    let answer;
    const host = mountController({
      blocks: [block("b1", "paragraph", "base")],
      readText: async () => "pegado",
      thresholdWarnings: () => ["Caracteres"],
      confirmThresholds: () => new Promise((resolve) => { answer = resolve; }),
    });
    selectText(host.root.querySelector("p").firstChild, 2);
    pressPastePlain(host.controller);
    await waitFor(() => answer, "confirmation");
    if (change === "reload") host.controller.load({ title: "T", blocks: [block("b2", "paragraph", "otra")] });
    else host.controller.setReadOnly(true);
    const expected = host.root.textContent;
    answer(true);
    await settle(20);
    expect(host.root.textContent).toBe(expected);
    expect(host.changes).not.toContain("Pegar");
  });

  it("replaces a selection of several blocks without leaving an empty one", async () => {
    const host = mountController({
      blocks: [block("b1", "paragraph", "uno"), block("b2", "bullet", "dos"), block("b3", "paragraph", "tres")],
      readText: async () => "A\nB",
    });
    window.getSelection().setBaseAndExtent(host.root.firstChild.firstChild, 0, host.root.lastChild.firstChild, 4);
    pressPastePlain(host.controller);
    await pasted(host);
    expect(model(host)).toEqual([["paragraph", "A"], ["paragraph", "B"]]);
    host.controller.undo();
    expect(model(host)).toEqual([["paragraph", "uno"], ["bullet", "dos"], ["paragraph", "tres"]]);
  });

  it("replaces blocks selected from the root where they were", async () => {
    for (const [from, to, expected] of [
      [0, 3, ["A", "B"]],
      [1, 2, ["uno", "A", "B", "tres"]],
      [0, 1, ["A", "B", "dos", "tres"]],
    ]) {
      const host = mountController({
        blocks: [block("b1", "paragraph", "uno"), block("b2", "paragraph", "dos"), block("b3", "paragraph", "tres")],
        readText: async () => "A\nB",
      });
      window.getSelection().setBaseAndExtent(host.root, from, host.root, to);
      pressPastePlain(host.controller);
      await pasted(host);
      expect(model(host).map(([, value]) => value)).toEqual(expected);
    }
  });

  it("splits list items and headings around pasted lines", async () => {
    for (const [type, extra] of [["bullet", {}], ["heading", { level: 2 }]]) {
      const host = mountController({ blocks: [block("b1", type, "hola", extra)], readText: async () => "A\nB" });
      selectText(host.root.firstChild.firstChild, 2);
      pressPastePlain(host.controller);
      await pasted(host);
      expect(model(host)).toEqual([
        [type, "ho"], ["paragraph", "A"], ["paragraph", "B"], [type === "heading" ? "paragraph" : type, "la"],
      ]);
    }
  });

  it("keeps several lines inside a table cell", async () => {
    const host = mountController({
      blocks: [{ id: "t1", type: "table", rows: [[[textRun("ab")], [textRun("z")]]] }],
      readText: async () => "1\n\n2\n",
    });
    selectText(host.root.querySelector("td").firstChild, 1);
    pressPastePlain(host.controller);
    await pasted(host);
    const blocks = host.controller.blocks();
    expect(blocks).toHaveLength(1);
    expect(blocks[0].rows[0].map((cell) => cell.map((run) => run.text).join(""))).toEqual(["a1\n\n2b", "z"]);
  });

  it("restores a paragraph when deleting leaves the editor without blocks", () => {
    for (const leftover of ["", "<br>"]) {
      const host = mountController();
      host.root.innerHTML = leftover;
      window.getSelection().collapse(host.root, 0);
      host.controller.onInput(new InputEvent("input", { inputType: "deleteContentBackward" }));
      expect(host.root.innerHTML).toBe("<p><br></p>");
      expect(host.root.firstChild.contains(window.getSelection().anchorNode)).toBe(true);
    }
  });
});
