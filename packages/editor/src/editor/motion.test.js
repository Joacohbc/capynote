// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCK_MS, caretBox, createMotion } from "@/editor/motion.ts";

const rect = (left, top, height = 20) => ({ left, top, height, width: 0 });
let root, layer, motion, frames, enabled, reduced, animated, caretRects;

const nextFrame = () => { const run = frames; frames = []; for (const fn of run) fn(); };
const mutated = async () => { await new Promise((resolve) => setTimeout(resolve, 0)); nextFrame(); };
const caret = () => layer.querySelector(".smooth-caret");
const isNative = () => caret().hidden && !root.classList.contains("has-smooth-caret");

function moveTo(left, top) {
  caretRects = [rect(left, top)];
  document.dispatchEvent(new Event("selectionchange"));
  nextFrame();
}

beforeEach(() => {
  frames = []; enabled = true; reduced = false; animated = []; caretRects = [rect(10, 5)];
  vi.stubGlobal("requestAnimationFrame", (fn) => frames.push(fn));
  vi.stubGlobal("matchMedia", (query) => ({ get matches() { return query.includes("reduced") && reduced; } }));
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() => caretRects);
  Element.prototype.animate = vi.fn(function animate(keyframes, options) {
    animated.push({ el: this, keyframes, options });
    return { cancel() {}, onfinish: null };
  });
  layer = document.createElement("div");
  root = document.createElement("div");
  root.contentEditable = "true";
  root.tabIndex = 0;
  root.innerHTML = "<p>uno</p><p>dos</p>";
  layer.append(root);
  document.body.replaceChildren(layer);
  motion = createMotion({ root, layer, isEnabled: () => enabled });
  root.focus();
  window.getSelection().collapse(root.firstChild.firstChild, 1);
  nextFrame();
});

afterEach(() => {
  motion.destroy();
  delete Element.prototype.animate;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const blocksAnimated = () => animated.filter(({ options }) => options.duration === BLOCK_MS);

describe("smooth caret", () => {
  it("appears in its place and slides to the next one", () => {
    expect(isNative()).toBe(false);
    expect(caret().style.transform).toBe("translate(10px, 5px)");
    expect(caret().style.transitionDuration).toBe("0s");
    moveTo(18, 5);
    expect(caret().style.transform).toBe("translate(18px, 5px)");
    expect(caret().style.transitionDuration).toBe("80ms");
  });

  it("gives way to the native caret when it cannot be sure of the place", () => {
    for (const rects of [[], [rect(1, 1), rect(9, 9)], [rect(1, 1, 0)]]) {
      moveTo(18, 5);
      expect(isNative()).toBe(false);
      caretRects = rects;
      document.dispatchEvent(new Event("selectionchange"));
      nextFrame();
      expect(isNative()).toBe(true);
    }
  });

  it("gives way while text is selected, while composing, without focus and when read-only", () => {
    window.getSelection().setBaseAndExtent(root.firstChild.firstChild, 0, root.firstChild.firstChild, 2);
    moveTo(10, 5);
    expect(isNative()).toBe(true);
    window.getSelection().collapse(root.firstChild.firstChild, 1);
    moveTo(10, 5);
    expect(isNative()).toBe(false);

    root.dispatchEvent(new Event("compositionstart"));
    expect(isNative()).toBe(true);
    moveTo(12, 5);
    expect(isNative()).toBe(true);
    root.dispatchEvent(new Event("compositionend"));
    nextFrame();
    expect(isNative()).toBe(false);

    root.blur();
    expect(isNative()).toBe(true);
  });

  it("gives way at a line wrap, where one offset has two places", () => {
    const text = root.firstChild.firstChild;
    const collapsed = { startContainer: text, startOffset: 1, getClientRects: () => [rect(0, 30)] };
    const at = (range) => caretBox({ rangeCount: 1, isCollapsed: true, getRangeAt: () => range });
    caretRects = [rect(90, 0)];
    expect(at(collapsed)).toBeNull();
    caretRects = [rect(90, 31)];
    expect(at(collapsed)).toEqual({ left: 0, top: 30, height: 20 });
  });

  it("measures the line break of an empty block", () => {
    const p = document.createElement("p");
    const br = document.createElement("br");
    p.append(br);
    br.getClientRects = () => [rect(3, 4)];
    const selection = (offset) => ({ rangeCount: 1, isCollapsed: true, getRangeAt: () => ({ startContainer: p, startOffset: offset, getClientRects: () => [] }) });
    expect(caretBox(selection(0))).toEqual({ left: 3, top: 4, height: 20 });
    p.prepend("a");
    expect(caretBox(selection(0))).toBeNull();
  });
});

describe("block transitions", () => {
  it("animates a new block and an indent, and leaves no trace in the HTML", async () => {
    const block = document.createElement("div");
    block.dataset.indent = "1";
    root.append(block);
    await mutated();
    expect(blocksAnimated().map(({ el }) => el)).toEqual([block]);
    const html = root.innerHTML;
    animated = [];
    block.dataset.indent = "2";
    await mutated();
    expect(blocksAnimated()[0].keyframes[0].transform).toBe("translateX(-22px)");
    expect(root.innerHTML).toBe(html.replace('data-indent="1"', 'data-indent="2"'));
  });

  it("does not animate a whole note, a removed block or typed text", async () => {
    root.innerHTML = "<p>a</p><p>b</p><p>c</p>";
    await mutated();
    const lost = document.createElement("p");
    root.append(lost);
    lost.remove();
    root.firstChild.firstChild.data = "ab";
    await mutated();
    expect(blocksAnimated()).toEqual([]);
  });
});

it("does nothing when it is off or the system asks for less motion", async () => {
  for (const turnOff of [() => { enabled = false; }, () => { enabled = true; reduced = true; }]) {
    turnOff();
    animated = [];
    moveTo(30, 5);
    root.append(document.createElement("p"));
    await mutated();
    expect(isNative()).toBe(true);
    expect(animated).toEqual([]);
  }
});

it("removes everything when the editor closes", () => {
  motion.destroy();
  expect(caret()).toBeNull();
  expect(root.className).toBe("");
  moveTo(40, 5);
  expect(root.className).toBe("");
});
