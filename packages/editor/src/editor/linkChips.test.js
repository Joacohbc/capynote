// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEditorController } from "@/editor/controller.ts";
import { printableNote } from "@/print/print.ts";

let current = null;
afterEach(() => { current?.destroy(); current = null; document.body.replaceChildren(); });

const text = (value, more = {}) => ({ type: "text", text: value, ...more });
const URL_A = "https://github.com/a/b";
const chipRun = (value = "Repo", linkChip = {}) => text(value, { link: URL_A, linkChip });

function setup(children, readText = async () => "", isLinkChipOnPaste = undefined) {
  const root = document.createElement("div");
  root.contentEditable = "true";
  document.body.replaceChildren(root);
  const openUrl = vi.fn(async () => {});
  const notices = [];
  let state = null;
  const controller = createEditorController({
    root, token: "t", t: (value) => value, limits: { maxTextChars: 1000 },
    thresholdWarnings: () => [], confirmThresholds: async () => true,
    mediaDataFor: async () => ({ url: null, dims: { width: 0, height: 0 } }),
    stageFile: async () => ({}), pickFiles: async () => [], readClipboardImage: async () => null,
    readText, isLinkChipOnPaste, openUrl, onNotice: (value) => notices.push(value), onStateChange: (value) => { state = value; },
  });
  current = controller;
  controller.load({ title: "T", blocks: [{ id: "b1", type: "paragraph", children }] });
  return { root, controller, openUrl, notices, state: () => state, runs: () => controller.blocks()[0].children, chip: () => root.querySelector(".linkchip") };
}

function select(node, start, end = start) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

const mouse = (target, more = {}) => ({ target, button: 0, detail: 1, preventDefault() {}, ...more });
const key = (name) => new KeyboardEvent("keydown", { key: name, code: name, cancelable: true });
const paste = (controller, data) => controller.onPaste({ preventDefault() {}, clipboardData: { items: [], files: [], getData: (type) => data[type] ?? "" } });

describe("link chips in the editor", () => {
  it("turns a link into a chip and back from the link bar, and undoes it", () => {
    const { root, controller, runs, chip } = setup([text("ver "), text("mi repo", { link: URL_A })]);
    select(root.querySelector("a").firstChild, 2);
    controller.openLinkBar();
    controller.updateLinkBar({ chip: true });
    controller.applyLink();
    expect(runs()[1]).toMatchObject({ text: "mi repo", link: URL_A, linkChip: {} });

    controller.onMouseDown(mouse(chip()));
    controller.updateLinkBar({ chip: false });
    controller.applyLink();
    expect(runs()[1]).toMatchObject({ text: "mi repo", link: URL_A });
    expect(runs()[1]).not.toHaveProperty("linkChip");

    controller.undo();
    expect(runs()[1]).toHaveProperty("linkChip");
    expect(chip().classList.contains("selected")).toBe(false);
    controller.undo();
    expect(chip()).toBeNull();
  });

  it("edits title, address and icon of a clicked chip and keeps its unknown fields", () => {
    const { controller, state, runs, chip } = setup([chipRun("Repo", { icon: "future", x: 1 })]);
    controller.onMouseDown(mouse(chip()));
    expect(state().linkBar).toMatchObject({ url: URL_A, title: "Repo", icon: "future", chip: true, selected: true });
    controller.setLinkUrl("https://example.com/x");
    controller.updateLinkBar({ title: "Otro", icon: "video" });
    controller.applyLink();
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ text: "Otro", link: "https://example.com/x", linkChip: { icon: "video", x: 1 } });
    expect(state().linkBar).toBeNull();

    controller.onMouseDown(mouse(chip()));
    controller.updateLinkBar({ title: "  ", icon: "" });
    controller.applyLink();
    expect(runs()[0].text).toBe("example.com/x");
    expect(runs()[0].linkChip).toEqual({ x: 1 });
  });

  it("shows the icon and title at once, as one undo step with the rest of the edit", () => {
    const { controller, runs, chip, state } = setup([chipRun("Repo", { x: 1 })]);
    controller.onMouseDown(mouse(chip()));
    const drawn = () => chip().querySelector("path").getAttribute("d");
    const before = drawn();
    controller.updateLinkBar({ icon: "video" });
    expect(drawn()).not.toBe(before);
    controller.updateLinkBar({ title: "Otro" });
    controller.setLinkUrl("https://exam");
    expect(chip().classList.contains("selected")).toBe(true);
    expect(state().linkBar).toMatchObject({ icon: "video", title: "Otro" });
    expect(runs()[0]).toMatchObject({ text: "Otro", link: URL_A, linkChip: { icon: "video", x: 1 } });
    controller.setLinkUrl("https://example.com/x");
    controller.applyLink();
    expect(runs()[0]).toMatchObject({ text: "Otro", link: "https://example.com/x" });
    controller.undo();
    expect(runs()[0]).toMatchObject({ text: "Repo", link: URL_A, linkChip: { x: 1 } });
    expect(state().canUndo).toBe(false);
  });

  it("keeps the shown icon when the bar is left, and takes it back when it is cancelled", () => {
    const { root, controller, runs, chip, state } = setup([chipRun(), text("fin")]);
    controller.onMouseDown(mouse(chip()));
    controller.updateLinkBar({ icon: "video", title: "Otro" });
    controller.cancelLinkBar();
    expect(runs()[0]).toMatchObject({ text: "Repo", linkChip: {} });
    expect(runs()[0].linkChip).not.toHaveProperty("icon");
    expect(state().canUndo).toBe(false);

    controller.onMouseDown(mouse(chip()));
    controller.updateLinkBar({ icon: "video" });
    controller.onMouseDown(mouse(root.querySelector("p")));
    expect(runs()[0].linkChip).toEqual({ icon: "video" });
    expect(chip().classList.contains("selected")).toBe(false);
  });

  it("keeps the chip when the new address is not allowed", () => {
    const { controller, notices, runs, chip } = setup([chipRun()]);
    controller.onMouseDown(mouse(chip()));
    controller.setLinkUrl("javascript:alert(1)");
    controller.applyLink();
    expect(runs()[0].link).toBe(URL_A);
    expect(notices).toHaveLength(1);
  });

  it("opens with Ctrl+click, or with a click in a read-only note", () => {
    const { controller, openUrl, state, chip } = setup([chipRun()]);
    controller.onMouseDown(mouse(chip(), { ctrlKey: true }));
    controller.onClick(mouse(chip()));
    expect(openUrl).not.toHaveBeenCalled();
    controller.onClick(mouse(chip(), { ctrlKey: true }));
    expect(openUrl).toHaveBeenCalledWith(URL_A);
    controller.setReadOnly(true);
    controller.onMouseDown(mouse(chip()));
    controller.onClick(mouse(chip()));
    expect(openUrl).toHaveBeenCalledTimes(2);
    expect(state().linkBar).toBeNull();
  });

  it("is deleted whole when selected and next to the caret", () => {
    const { root, controller, runs, chip } = setup([chipRun(), text("fin")]);
    controller.onMouseDown(mouse(chip()));
    controller.onKeyDown(key("Backspace"));
    expect(runs()).toMatchObject([{ text: "fin" }]);
    controller.undo();
    select(root.querySelector("p").lastChild, 0);
    controller.onKeyDown(key("Backspace"));
    expect(runs()).toMatchObject([{ text: "fin" }]);
  });

  it("removes the link and leaves its address, not only the title", () => {
    const { controller, runs, chip } = setup([text("a "), chipRun()]);
    controller.onMouseDown(mouse(chip()));
    controller.removeLink();
    expect(runs()).toMatchObject([{ text: `a ${URL_A}`, link: null }]);
    controller.undo();
    expect(runs()[1]).toMatchObject({ text: "Repo", link: URL_A, linkChip: {} });
  });

  it("turns a pasted address into a chip and never an unsafe one", async () => {
    const { root, controller, runs } = setup([text("a")]);
    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": ` ${URL_A}\n` });
    expect(runs()[1]).toMatchObject({ text: "a/b", link: URL_A, linkChip: {} });
    controller.undo();
    expect(runs()).toMatchObject([{ text: "a" }]);

    document.execCommand = vi.fn(() => true);
    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": "javascript:alert(1)" });
    expect(root.querySelector(".linkchip")).toBeNull();
    delete document.execCommand;
  });

  it("marks the addresses inside pasted text, HTML and lists", async () => {
    const { root, controller, runs } = setup([text("a")]);
    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": ` mira ${URL_A}, ya` });
    expect(runs()).toMatchObject([{ text: "a mira " }, { text: "a/b", link: URL_A, linkChip: {} }, { text: ", ya", link: null }]);
    controller.undo();
    expect(runs()).toMatchObject([{ text: "a" }]);

    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": "x", "text/html": `<p>ver ${URL_A} y <a href="${URL_A}">el repo</a></p>` });
    expect(runs().filter((run) => run.link)).toMatchObject([{ linkChip: {} }, { text: "el repo" }]);
    expect(runs().at(-1)).not.toHaveProperty("linkChip");

    controller.load({ title: "T", blocks: [{ id: "b1", type: "paragraph", children: [text("a")] }] });
    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": `- uno ${URL_A}\n- dos` });
    expect(root.querySelectorAll(".linkchip")).toHaveLength(1);
  });

  it("pastes plain links when chips are turned off", async () => {
    const { root, controller, runs } = setup([text("a")], undefined, () => false);
    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": ` ${URL_A} ` });
    await paste(controller, { "text/plain": ` y ${URL_A}` });
    expect(root.querySelector(".linkchip")).toBeNull();
    expect(runs().filter((run) => run.link)).toMatchObject([{ text: URL_A, link: URL_A }, { text: URL_A, link: URL_A }]);
  });

  it("does not nest a link inside another", async () => {
    const { root, controller } = setup([text("enlace", { link: URL_A })]);
    document.execCommand = vi.fn(() => true);
    select(root.querySelector("a").firstChild, 3);
    await paste(controller, { "text/plain": `ver ${URL_A}` });
    expect(root.querySelector("a a")).toBeNull();
    expect(document.execCommand).toHaveBeenCalledWith("insertText", false, `ver ${URL_A}`);
    delete document.execCommand;
  });

  it("names a pasted chip as the copied link", async () => {
    const { root, controller, runs } = setup([text("a")]);
    select(root.querySelector("p").firstChild, 1);
    await paste(controller, { "text/plain": URL_A, "text/html": `<a href="${URL_A}">El repositorio</a>` });
    expect(runs()[1]).toMatchObject({ text: "El repositorio", linkChip: {} });
  });

  it("pastes plain text as it is, and never makes a chip in code", async () => {
    const { root, controller } = setup([text("a")], async () => URL_A);
    document.execCommand = vi.fn(() => true);
    select(root.querySelector("p").firstChild, 1);
    await controller.onKeyDown(new KeyboardEvent("keydown", { key: "V", code: "KeyV", ctrlKey: true, shiftKey: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.execCommand).toHaveBeenCalledWith("insertText", false, URL_A);
    controller.setBlockType("codeblock");
    select(root.querySelector("pre").firstChild, 1);
    await paste(controller, { "text/plain": URL_A });
    expect(root.querySelector(".linkchip")).toBeNull();
    delete document.execCommand;
  });

  it("keeps title and icon in the printed copy", async () => {
    const { root, controller, chip } = setup([chipRun()]);
    controller.onMouseDown(mouse(chip()));
    const page = await printableNote(root, { title: "T", urlFor: async () => "" });
    const printed = page.querySelector(".linkchip");
    expect(printed.textContent).toBe("Repo");
    expect(printed.querySelector("svg path")).toBeTruthy();
    expect(printed.classList.contains("selected")).toBe(false);
  });

  it("survives copy and paste between notes", async () => {
    const { root, controller } = setup([text("a "), chipRun("Repo", { icon: "video" })]);
    const range = document.createRange();
    range.selectNodeContents(root.querySelector("p"));
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    const data = {};
    controller.onCopy({ preventDefault() {}, clipboardData: { setData: (type, value) => { data[type] = value; } } });
    expect(data["text/plain"]).toBe(`a [Repo](${URL_A})`);
    controller.destroy();
    const other = setup([text("b")]);
    select(other.root.querySelector("p").firstChild, 1);
    await paste(other.controller, data);
    expect(other.runs().at(-1)).toMatchObject({ text: "Repo", linkChip: { icon: "video" } });
  });

  describe("arrows beside a chip", () => {
    const imageChip = { type: "chip", id: "n1", image: { stagedName: "a.png", assetName: "a.png", width: 9, height: 9, sizeBytes: 9 } };
    const press = (controller, name, more = {}) => {
      const event = new KeyboardEvent("keydown", { key: name, code: name, cancelable: true, ...more });
      controller.onKeyDown(event);
      return event.defaultPrevented;
    };
    /** Text of the block before the caret, with each chip as `#`. */
    const before = (root) => {
      const { focusNode, focusOffset } = window.getSelection();
      const range = document.createRange();
      range.setStart(root.firstElementChild, 0);
      range.setEnd(focusNode, focusOffset);
      const holder = document.createElement("div");
      holder.append(range.cloneContents());
      for (const chip of holder.querySelectorAll(".nchip, .linkchip")) chip.replaceWith("#");
      return holder.textContent.replace(/\u200b/g, "");
    };

    it.each([["image", imageChip], ["link", chipRun()], ["bold link", chipRun("Repo", {})]])("crosses a %s chip in one press, also at both edges of the line", (name, run) => {
      const item = name === "bold link" ? { ...run, bold: true } : run;
      const { root, controller } = setup([item, text("ab"), item]);
      select(root.firstElementChild.firstChild, 0);
      expect(press(controller, "ArrowRight")).toBe(true);
      expect(before(root)).toBe("#");
      expect(press(controller, "ArrowLeft")).toBe(true);
      expect(before(root)).toBe("");
      const middle = [...root.firstElementChild.childNodes].find((node) => node.data?.includes("ab"));
      select(middle, middle.data.length);
      expect(press(controller, "ArrowRight")).toBe(true);
      expect(before(root)).toBe("#ab#");
      expect(press(controller, "ArrowLeft")).toBe(true);
      expect(before(root)).toBe("#ab");
      expect(press(controller, "ArrowLeft")).toBe(false);
    });

    it("has a place at both sides after a line break or when typing removed it", () => {
      const { root, controller } = setup([text("a\n"), imageChip, text("\nb")]);
      const chip = root.querySelector(".nchip");
      const sides = () => [chip.previousSibling?.nodeType, chip.nextSibling?.nodeType];
      expect(sides()).toEqual([3, 3]);
      chip.previousSibling.remove();
      chip.nextSibling.remove();
      select(root.firstElementChild.firstChild, 1);
      controller.onInput({ inputType: "deleteContentBackward" });
      expect(sides()).toEqual([3, 3]);
    });

    it("opens the bar of the chip beside the caret, the one just crossed when there are two", () => {
      const { root, controller, state } = setup([text("a "), chipRun("Uno"), chipRun("Dos"), text(" fin")]);
      const [one] = root.querySelectorAll(".linkchip");
      const opened = () => {
        controller.openLinkBar();
        const { linkBar } = state();
        controller.cancelLinkBar();
        return linkBar;
      };
      select(root.firstElementChild.firstChild, 2);
      expect(opened()).toMatchObject({ title: "Uno", url: URL_A, chip: true, editing: true, selected: false });
      expect(before(root)).toBe("a #");
      expect(root.querySelector(".linkchip.selected")).toBeNull();

      select(one.nextSibling, 1);
      press(controller, "ArrowRight");
      press(controller, "ArrowLeft");
      expect(before(root)).toBe("a #");
      expect(opened().title).toBe("Dos");
      press(controller, "ArrowLeft");
      press(controller, "ArrowLeft");
      press(controller, "ArrowRight");
      expect(opened().title).toBe("Uno");

      select(root.firstElementChild.firstChild, 1);
      expect(opened()).toMatchObject({ chip: false, editing: false });
    });

    it("leaves a clicked chip to the side of the arrow, and Shift extends the selection over it", () => {
      const { root, controller, state } = setup([imageChip]);
      controller.onMouseDown(mouse(root.querySelector(".nchip")));
      expect(press(controller, "ArrowLeft")).toBe(true);
      expect(state().chipBar).toBeNull();
      expect(before(root)).toBe("");
      expect(press(controller, "ArrowRight", { shiftKey: true })).toBe(true);
      // Not the focus: happy-dom's `extend` reports it at the wrong end.
      const range = window.getSelection().getRangeAt(0);
      expect(range.comparePoint(root.firstElementChild, 1)).toBe(0);
      expect(range.comparePoint(root.firstElementChild, 2)).toBe(0);
    });
  });

  it("marks the chips inside the selected text, and only on screen", () => {
    const { root, controller, chip } = setup([text("antes "), chipRun(), text(" después")]);
    controller.start();
    const change = () => document.dispatchEvent(new Event("selectionchange"));
    const paragraph = root.querySelector("p");
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    change();
    expect(chip().classList.contains("in-selection")).toBe(true);
    const data = {};
    controller.onCopy({ preventDefault() {}, clipboardData: { setData: (type, value) => { data[type] = value; } } });
    expect(data["text/html"]).not.toContain("in-selection");

    controller.setBlockType("quote");
    controller.undo();
    expect(root.querySelector("p .linkchip")).toBeTruthy();
    select(root.querySelector("p").firstChild, 2);
    change();
    expect(root.querySelector(".in-selection")).toBeNull();
    select(root.querySelector("p").firstChild, 0, 4);
    change();
    expect(root.querySelector(".in-selection")).toBeNull();
  });

  it("leaves the caret where a bold chip was", () => {
    const { root, controller, chip } = setup([text("antes"), { ...chipRun(), bold: true }, text("después")]);
    controller.onMouseDown(mouse(chip()));
    controller.onKeyDown(key("Backspace"));
    const { anchorNode, anchorOffset } = window.getSelection();
    const before = document.createRange();
    before.setStart(root.querySelector("p"), 0);
    before.setEnd(anchorNode, anchorOffset);
    expect(before.toString()).toBe("antes");
    expect(root.querySelector("strong")).toBeNull();
  });

  it("leaves its address when the block becomes code", () => {
    const { root, controller } = setup([text("ver "), chipRun(), text(" ya")]);
    const last = root.querySelector("p").lastChild;
    select(last, last.data.length);
    controller.setBlockType("codeblock");
    const pre = root.querySelector("pre");
    expect(pre.textContent).toBe(`ver ${URL_A} ya`);
    expect(window.getSelection().anchorOffset).toBe(pre.textContent.length);
  });
});
