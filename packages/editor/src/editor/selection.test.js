// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  atBlockStart,
  caretBlock,
  offsetIn,
  placeCaret,
  pointAt,
  restoreSel,
  saveSel,
  selectedBlocks,
  topOf,
  unitsOf,
} from "@/editor/selection.js";

function mount() {
  const root = document.createElement("div");
  root.contentEditable = "true";
  root.innerHTML = "<p>hola <strong>mundo</strong></p><p>otro</p>";
  document.body.replaceChildren(root);
  root.focus();
  return root;
}

describe("selection helpers", () => {
  it("maps offsets and points across text and elements", () => {
    const root = mount();
    const p = root.firstElementChild;
    const strong = p.querySelector("strong");
    const text = strong.firstChild;
    expect(topOf(root, text)).toBe(p);
    expect(unitsOf(p)).toBe(10);
    expect(offsetIn(p, text, 3)).toBe(8);
    expect(pointAt(p, 8)).toEqual([text, 3]);
    expect(pointAt(p, 0)).toEqual([p.firstChild, 0]);
  });

  it("saves and restores a selection inside the root", () => {
    const root = mount();
    const p = root.firstElementChild;
    placeCaret(p.firstChild, 2);
    const saved = saveSel(root);
    expect(saved.a).toEqual([0, 2]);
    placeCaret(root.lastElementChild.firstChild, 4);
    expect(caretBlock(root)).toBe(root.lastElementChild);
    restoreSel(root, saved);
    expect(window.getSelection().anchorNode).toBe(p.firstChild);
    expect(window.getSelection().anchorOffset).toBe(2);
    expect(atBlockStart(root, p)).toBe(false);
    placeCaret(p, 0);
    expect(atBlockStart(root, p)).toBe(true);
  });

  it("lists selected blocks from anchor block to focus block", () => {
    const root = mount();
    const first = root.firstElementChild;
    const second = root.lastElementChild;
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(second, 1);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    expect(selectedBlocks(root)).toEqual([first, second]);
  });
});
