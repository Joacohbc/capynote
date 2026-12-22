// Selection and caret helpers for the contenteditable editor. Functions receive the root so they
// can be tested in happy-dom without a mounted component.
import { isChipNode } from "@/dom.ts";

export function topOf(root, node) {
  let cur = node;
  while (cur && cur.parentNode !== root) cur = cur.parentNode;
  return cur ?? null;
}

export function unitsOf(node) {
  if (node.nodeType === 3) return node.data.length;
  if (node.nodeName === "BR" || node.nodeName === "IMG" || isChipNode(node)) return 1;
  let units = 0;
  for (const child of node.childNodes) units += unitsOf(child);
  return units;
}

export function selectionInside(root, view = globalThis) {
  const sel = view.getSelection?.();
  return sel?.rangeCount && root?.contains(sel.anchorNode) ? sel : null;
}

export function offsetIn(block, node, offset) {
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(node, offset);
  return unitsOf(range.cloneContents());
}

export function pointAt(block, startUnits) {
  const doc = block.ownerDocument;
  const view = doc.defaultView ?? globalThis;
  const walker = doc.createTreeWalker(block, view.NodeFilter.SHOW_TEXT | view.NodeFilter.SHOW_ELEMENT);
  let units = startUnits;
  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === 1 && node.parentElement?.closest?.(".nchip")) {
      node = walker.nextNode();
      continue;
    }
    if (node.nodeType === 3) {
      if (units <= node.data.length) return [node, units];
      units -= node.data.length;
    } else if (node.nodeName === "BR" || node.nodeName === "IMG" || isChipNode(node)) {
      const index = [...node.parentNode.childNodes].indexOf(node);
      if (units === 0) return [node.parentNode, index];
      units -= 1;
      if (units === 0 && node.nodeName !== "BR") return [node.parentNode, index + 1];
    }
    node = walker.nextNode();
  }
  return [block, block.childNodes.length];
}

export function saveSel(root, view = globalThis) {
  const sel = selectionInside(root, view);
  if (!sel) return null;
  const point = (node, offset) => {
    const block = topOf(root, node);
    return block ? [[...root.children].indexOf(block), offsetIn(block, node, offset)] : null;
  };
  return { a: point(sel.anchorNode, sel.anchorOffset), f: point(sel.focusNode, sel.focusOffset) };
}

export function restoreSel(root, saved, view = globalThis) {
  if (!saved?.a) return;
  const resolve = ([index, units]) => {
    const block = root.children[Math.min(index, root.children.length - 1)];
    return block ? pointAt(block, units) : [root, 0];
  };
  const [an, ao] = resolve(saved.a);
  const [fn, fo] = resolve(saved.f ?? saved.a);
  view.getSelection()?.setBaseAndExtent(an, ao, fn, fo);
}

export function placeCaret(node, offset = 0, view = globalThis) {
  const doc = node.ownerDocument ?? document;
  const range = doc.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const sel = view.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

export function selectedBlocks(root, view = globalThis) {
  const sel = selectionInside(root, view);
  if (!sel) return [];
  const range = sel.getRangeAt(0);
  const first = topOf(root, range.startContainer);
  const last = topOf(root, range.endContainer);
  if (!first) return [];
  const out = [];
  for (let el = first; el; el = el.nextElementSibling) {
    out.push(el);
    if (el === last) break;
  }
  return out;
}

export function caretBlock(root, view = globalThis) {
  const sel = selectionInside(root, view);
  return sel ? topOf(root, sel.anchorNode) : null;
}

export function atBlockStart(root, block, view = globalThis) {
  const sel = selectionInside(root, view);
  if (!sel?.isCollapsed) return false;
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(sel.anchorNode, sel.anchorOffset);
  const frag = range.cloneContents();
  return !frag.textContent.replace(/\u200b/g, "").length && !frag.querySelector(".nchip, img, br");
}

export function textBeforeCaret(root, block, view = globalThis) {
  const sel = selectionInside(root, view);
  if (!sel) return "";
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(sel.anchorNode, sel.anchorOffset);
  return range.toString().replace(/\u00a0/g, " ");
}

export function currentCell(root, view = globalThis) {
  const sel = selectionInside(root, view);
  const node = sel?.anchorNode;
  return (node?.nodeType === 1 ? node : node?.parentElement)?.closest("td") ?? null;
}
