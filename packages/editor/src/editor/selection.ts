// Selection and caret helpers for the contenteditable editor. Functions receive the root so they
// can be tested in happy-dom without a mounted component.
import { isAtom } from "@/editor/dom.ts";

export type SavedSelection = { a: [number, number] | null; f: [number, number] | null };
export type SelectionView = Pick<Window, "getSelection">;

export function topOf(root: Element, node: Node | null | undefined): Element | null {
  let cur: Node | null | undefined = node;
  while (cur && cur.parentNode !== root) cur = cur.parentNode;
  return (cur as Element | null) ?? null;
}

export function unitsOf(node: Node): number {
  if (node.nodeType === 3) return (node as Text).data.length;
  if (node.nodeName === "BR" || node.nodeName === "IMG" || isAtom(node)) return 1;
  let units = 0;
  for (const child of node.childNodes) units += unitsOf(child);
  return units;
}

export function selectionInside(root: Element | null | undefined, view: SelectionView = globalThis): Selection | null {
  const sel = view.getSelection?.();
  return sel?.rangeCount && root?.contains(sel.anchorNode) ? sel : null;
}

export function offsetIn(block: Element, node: Node, offset: number): number {
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(node, offset);
  return unitsOf(range.cloneContents());
}

export function pointAt(block: Element, startUnits: number): [Node, number] {
  const doc = block.ownerDocument;
  const view = doc.defaultView ?? globalThis;
  const walker = doc.createTreeWalker(block, view.NodeFilter.SHOW_TEXT | view.NodeFilter.SHOW_ELEMENT);
  let units = startUnits;
  let node = walker.nextNode();
  while (node) {
    if (node.parentElement?.closest?.(".nchip, .linkchip")) {
      node = walker.nextNode();
      continue;
    }
    if (node.nodeType === 3) {
      if (units <= (node as Text).data.length) return [node, units];
      units -= (node as Text).data.length;
    } else if (node.nodeName === "BR" || node.nodeName === "IMG" || isAtom(node)) {
      const index = [...(node.parentNode as Node).childNodes].indexOf(node as ChildNode);
      if (units === 0) return [node.parentNode as Node, index];
      units -= 1;
      if (units === 0 && node.nodeName !== "BR") return [node.parentNode as Node, index + 1];
    }
    node = walker.nextNode();
  }
  return [block, block.childNodes.length];
}

export function saveSel(root: Element, view: SelectionView = globalThis): SavedSelection | null {
  const sel = selectionInside(root, view);
  if (!sel) return null;
  const point = (node: Node | null, offset: number): [number, number] | null => {
    const block = topOf(root, node);
    return block ? [[...root.children].indexOf(block), offsetIn(block, node as Node, offset)] : null;
  };
  return { a: point(sel.anchorNode, sel.anchorOffset), f: point(sel.focusNode, sel.focusOffset) };
}

export function restoreSel(root: Element, saved: SavedSelection | null | undefined, view: SelectionView = globalThis): void {
  if (!saved?.a) return;
  const resolve = ([index, units]: [number, number]): [Node, number] => {
    const block = root.children[Math.min(index, root.children.length - 1)];
    return block ? pointAt(block, units) : [root, 0];
  };
  const [an, ao] = resolve(saved.a);
  const [fn, fo] = resolve(saved.f ?? saved.a);
  view.getSelection()?.setBaseAndExtent(an, ao, fn, fo);
}

export function placeCaret(node: Node, offset: number = 0, view: SelectionView = globalThis): void {
  const doc = node.ownerDocument ?? document;
  const range = doc.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const sel = view.getSelection() as Selection;
  sel.removeAllRanges();
  sel.addRange(range);
}

const ZWSP = "\u200b";
const CHIPS = ".nchip, .linkchip";
/** Inline elements a chip can be inside of without anything else beside it. */
const INLINE = "strong, b, em, i, u, s, a, code";

/** The place for the caret right before (`dir` -1) or after (1) `chip`; creates its slot when there is none. */
export function pointBesideChip(chip: Element, dir: number): [Text, number] {
  const beside = (node: Node): Node | null => (dir < 0 ? node.previousSibling : node.nextSibling);
  let edge = chip;
  while (!beside(edge) && edge.parentElement?.matches(INLINE)) edge = edge.parentElement;
  let near = beside(edge);
  while (near?.nodeType === 1 && !isAtom(near) && near.firstChild) near = dir < 0 ? near.lastChild : near.firstChild;
  if (near?.nodeType !== 3) {
    near = chip.ownerDocument.createTextNode(ZWSP);
    if (dir < 0) edge.before(near);
    else edge.after(near);
  }
  const text = near as Text;
  if (dir < 0) return [text, text.data.length];
  return [text, text.data.startsWith(ZWSP) ? 1 : 0];
}

/** Editing can remove the slots, and a line break beside a chip leaves no place either. */
export function ensureChipSlots(within: Element): void {
  for (const chip of within.querySelectorAll(CHIPS)) {
    pointBesideChip(chip, -1);
    pointBesideChip(chip, 1);
  }
}

/** Where the caret goes to leave behind the slots at its side, which are not a step of their own. */
export function pastSlot(node: Node, offset: number, dir: number): number {
  if (node.nodeType !== 3) return offset;
  const { data } = node as Text;
  let next = offset;
  while ((dir < 0 ? data[next - 1] : data[next]) === ZWSP) next += dir;
  return next;
}

export function selectedBlocks(root: Element, view: SelectionView = globalThis): Element[] {
  const sel = selectionInside(root, view);
  if (!sel) return [];
  const range = sel.getRangeAt(0);
  const first = topOf(root, range.startContainer);
  const last = topOf(root, range.endContainer);
  if (!first) return [];
  const out: Element[] = [];
  for (let el: Element | null = first; el; el = el.nextElementSibling) {
    out.push(el);
    if (el === last) break;
  }
  return out;
}

export function caretBlock(root: Element, view: SelectionView = globalThis): Element | null {
  const sel = selectionInside(root, view);
  return sel ? topOf(root, sel.anchorNode) : null;
}

export function atBlockStart(root: Element, block: Element, view: SelectionView = globalThis): boolean {
  const sel = selectionInside(root, view);
  if (!sel?.isCollapsed) return false;
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(sel.anchorNode as Node, sel.anchorOffset);
  const frag = range.cloneContents();
  return !(frag.textContent as string).replace(/\u200b/g, "").length && !frag.querySelector(".nchip, img, br");
}

export function textBeforeCaret(root: Element, block: Element, view: SelectionView = globalThis): string {
  const sel = selectionInside(root, view);
  if (!sel) return "";
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(sel.anchorNode as Node, sel.anchorOffset);
  return range.toString().replace(/\u00a0/g, " ");
}

export function currentCell(root: Element, view: SelectionView = globalThis): HTMLTableCellElement | null {
  const sel = selectionInside(root, view);
  const node = sel?.anchorNode;
  return ((node?.nodeType === 1 ? node : node?.parentElement) as Element | null | undefined)?.closest<HTMLTableCellElement>("td") ?? null;
}
