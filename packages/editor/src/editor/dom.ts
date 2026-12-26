// doc.json v3 ↔ the editor's DOM (.docs/notes.md). The editor is a contenteditable whose children are
// one element per block; `blocksFromDom` also reads foreign HTML (pastes), flattening lists.

import { makeBlockId } from "@/document/blocks.ts";
import { chipExtraFields } from "@/document/docJson.ts";
import { fitImageDimensions } from "@/document/imageSize.ts";
import { normalizeLinkTarget } from "@/document/links.ts";
import { CHIP_CHAR, isChip, makeImageChip, normalizeRuns } from "@/document/runs.ts";
import { ICONS } from "@/ui/icons.ts";
import { linkIcon } from "@/editor/linkIcons.ts";
import { normalizeColumnWidths } from "@/document/tableWidths.ts";
import { applyTableColumnWidths, applyTableCellWrap } from "@/editor/tableDom.ts";
import type { AssociatedFile, Block, Chip, Fields, LinkChip, MarkKey, Marks, Run, RunInput, RunList, TableBlock, TextBlockType } from "@/document/model.ts";

export const LIST_TYPES = ["bullet", "numbered", "check"];
const MARK_TAGS: readonly (readonly [MarkKey, string])[] = [["link", "a"], ["code", "code"], ["strike", "s"], ["underline", "u"], ["italic", "em"], ["bold", "strong"]];
const ZWSP = /​/g;

const SVG_NS = "http://www.w3.org/2000/svg";

type Token = string | null | undefined;

interface BlockElementOptions {
  id?: string;
  type?: string;
  extra?: Fields;
  level?: number;
  indent?: number;
  checked?: boolean;
}

interface RunsOfOptions {
  foreign?: boolean;
  chip?: (img: HTMLElement) => Chip | null;
}

interface BlocksFromDomOptions {
  token?: string | null;
  foreign?: boolean;
  assignIds?: boolean;
}

/** Raw text of a code block: `<br>` becomes a newline, ZWSP is removed, trailing newline is kept. */
export function rawCodeText(el: Node): string {
  const read = (node: Node): string => {
    if (node.nodeType === 3) return (node as Text).data;
    if (node.nodeType === 1 && (node as Element).tagName === "BR") return "\n";
    if (node.nodeType !== 1 && node.nodeType !== 11) return "";
    let out = "";
    for (const child of node.childNodes) out += read(child);
    return out;
  };
  return read(el).replace(ZWSP, "");
}

/** Text to put in a PRE: a final newline needs a filler one, which `codeText` takes away. */
export function rawCode(text: string): string {
  return text.endsWith("\n") ? `${text}\n` : text;
}

/** Serialized text of a code block: raw text without one trailing filler newline. */
export function codeText(el: Node): string {
  return rawCodeText(el).replace(/\n$/, "");
}

/** Creates the empty element for a block type. */
export function blockElement(doc: Document, type: string, { level = 1, indent = 0, checked = false }: BlockElementOptions = {}): HTMLElement {
  let el: HTMLElement;
  if (type === "heading") el = doc.createElement(`h${Math.max(1, Math.min(6, level))}`);
  else if (LIST_TYPES.includes(type)) {
    el = doc.createElement("div");
    el.className = "nlist";
    el.dataset.type = type;
    if (indent) el.dataset.indent = String(indent);
    if (type === "check" && checked) el.dataset.checked = "true";
  } else if (type === "table") {
    el = doc.createElement("table");
    el.className = "ntable";
  } else if (type === "quote") el = doc.createElement("blockquote");
  else if (type === "codeblock") el = doc.createElement("pre");
  else if (type === "divider") {
    el = doc.createElement("hr");
    el.contentEditable = "false";
  } else el = doc.createElement("p");
  return el;
}

/** The block type of one of the editor's top-level elements. */
export function blockTypeOf(el: Element): TextBlockType | "table" | "divider";
export function blockTypeOf(el: Element | null | undefined): TextBlockType | "table" | "divider" | null;
export function blockTypeOf(el: Element | null | undefined): TextBlockType | "table" | "divider" | null {
  const tag = el?.tagName;
  if (!tag) return null;
  if (/^H[1-6]$/.test(tag)) return "heading";
  if (tag === "DIV" && LIST_TYPES.includes((el as HTMLElement).dataset.type as string)) return (el as HTMLElement).dataset.type as TextBlockType;
  return ({ P: "paragraph", BLOCKQUOTE: "quote", PRE: "codeblock", HR: "divider", TABLE: "table" } as Record<string, TextBlockType | "table" | "divider">)[tag] ?? "paragraph";
}

export const isEmptyBlock = (el: Element): boolean => !(el.textContent as string).replace(ZWSP, "").length && !el.querySelector(".nchip, img");

/** Link chips are atoms too: one caret unit whose text is the title. */
export const isLinkChip = (node: Node | null | undefined): node is HTMLAnchorElement => node?.nodeType === 1 && (node as HTMLElement).classList.contains("linkchip");

export const isAtom = (node: Node | null | undefined): node is HTMLElement => isChipNode(node) || isLinkChip(node);

/** Image chips are atoms: one caret unit, never entered. */
export const isChipNode = (node: Node | null | undefined): node is HTMLElement => node?.nodeType === 1 && (node as HTMLElement).classList.contains("nchip");

/** Appends a <br> to empty blocks so the caret has somewhere to go. */
export function ensureCaretSlot(el: Element): void {
  if (el.tagName !== "HR" && el.tagName !== "TABLE" && isEmptyBlock(el) && !el.querySelector("br")) el.append(el.ownerDocument.createElement("br"));
}

function chipIcon(doc: Document, shapes: string, filled = false): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", filled ? "filled" : "stroked");
  // Only shapes of the files of the app get here, never of the note.
  svg.innerHTML = shapes;
  return svg;
}

/**
 * An image chip: a non-editable inline box labelled "Imagen #N" by a CSS counter. The picture is
 * its background, shown on hover or when the note displays images inline.
 */
export function chipElement(doc: Document, chip: Chip, token: Token): HTMLElement {
  const el = doc.createElement("span");
  el.className = "nchip";
  el.contentEditable = "false";
  el.title = chip.image.caption || chip.image.assetName || "";
  const { w, h } = fitImageDimensions(chip.image.width, chip.image.height, 480, 300);
  el.style.setProperty("--w", `${w}px`);
  el.style.setProperty("--h", `${h}px`);
  Object.assign(el.dataset, {
    nodeId: chip.id,
    staged: chip.image.stagedName,
    asset: chip.image.assetName || "",
    caption: chip.image.caption || "",
    w: String(chip.image.width || 0),
    h: String(chip.image.height || 0),
    size: String(chip.image.sizeBytes || 0),
    token: token ?? "",
  });
  if (chip.image.media && chip.image.media !== "image") {
    el.dataset.media = chip.image.media;
    el.append(chipIcon(doc, chip.image.media === "audio" ? ICONS.music : ICONS.play));
  }
  if (chip.image.extra && Object.keys(chip.image.extra).length) el.dataset.extra = JSON.stringify(chip.image.extra);
  if (chip.image.files?.length) el.dataset.files = JSON.stringify(chip.image.files);
  return el;
}

/** Fills a link chip with its icon and title. Icons are drawn here, never taken from the note. */
export function fillLinkChip(el: HTMLAnchorElement, title: string, link: string, chip: LinkChip): void {
  const doc = el.ownerDocument;
  el.className = "linkchip";
  el.contentEditable = "false";
  el.href = link;
  el.title = link;
  el.dataset.linkChip = JSON.stringify(chip);
  const { shapes, filled } = linkIcon(link, chip.icon);
  const label = doc.createElement("span");
  label.className = "linkchip-title";
  label.textContent = title;
  el.replaceChildren(chipIcon(doc, shapes, filled), label);
}

export function linkChipOf(el: HTMLElement): LinkChip {
  const value = parseDatasetJson(el.dataset.linkChip);
  return value && !Array.isArray(value) ? value : {};
}

/** An atom needs a place for the caret between it and `next`. */
const needsSlotBefore = (next: RunInput | undefined): boolean => !next || isChip(next) || Boolean(next.linkChip);

/** Appends styled runs to `parent`. Newlines become <br>. */
export function appendRuns(parent: Element | DocumentFragment, runs: RunList, token: Token): void {
  const doc = parent.ownerDocument;
  const list = runs ?? [];
  list.forEach((run, i) => {
    if (isChip(run)) {
      // WebKit cannot rest the caret before a leading non-editable atom or after a trailing one.
      if (i === 0) parent.append(doc.createTextNode("\u200b"));
      parent.append(chipElement(doc, run, token));
      if (needsSlotBefore(list[i + 1])) parent.append(doc.createTextNode("\u200b"));
      return;
    }
    const link = run.link ? normalizeLinkTarget(run.link) : null;
    if (link && run.linkChip) {
      if (i === 0) parent.append(doc.createTextNode("\u200b"));
      const anchor = doc.createElement("a");
      fillLinkChip(anchor, run.text, link, run.linkChip);
      let outer: HTMLElement = anchor;
      for (const [mark, tag] of MARK_TAGS) {
        if (mark === "link" || mark === "code" || !run[mark]) continue;
        const wrap = doc.createElement(tag);
        wrap.append(outer);
        outer = wrap;
      }
      parent.append(outer);
      if (needsSlotBefore(list[i + 1])) parent.append(doc.createTextNode("\u200b"));
      return;
    }
    const pieces = String(run.text ?? "").split("\n");
    let node: DocumentFragment | HTMLElement = doc.createDocumentFragment();
    pieces.forEach((piece, line) => {
      if (line) node.append(doc.createElement("br"));
      if (piece) node.append(doc.createTextNode(piece));
    });
    for (const [mark, tag] of MARK_TAGS.slice().reverse()) {
      if (!run[mark]) continue;
      if (mark === "link" && !link) continue;
      const wrap = doc.createElement(tag);
      if (mark === "link") (wrap as HTMLAnchorElement).href = link as string;
      wrap.append(node);
      node = wrap;
    }
    parent.append(node);
  });
}

export function renderBlock(doc: Document, block: Block, token: Token): HTMLElement {
  const el = blockElement(doc, block.type, block);
  el.dataset.id = block.id;
  if (block.extra) el.dataset.extra = JSON.stringify(block.extra);
  if (block.type === "divider") return el;
  if (block.type === "table") {
    const body = doc.createElement("tbody");
    for (const row of block.rows ?? []) {
      const tr = doc.createElement("tr");
      for (const cell of row) {
        const td = doc.createElement("td");
        appendRuns(td, cell, token);
        ensureCaretSlot(td);
        tr.append(td);
      }
      body.append(tr);
    }
    el.append(body);
    if (Array.isArray(block.colWidths)) {
      el.dataset.colWidths = JSON.stringify(normalizeColumnWidths(block.colWidths));
      applyTableColumnWidths(el as HTMLTableElement, block.colWidths);
    }
    if (block.cellWrap === "wrap" || block.cellWrap === "truncate") {
      el.dataset.cellWrap = block.cellWrap;
      applyTableCellWrap(el as HTMLTableElement, block.cellWrap);
    }
    return el;
  }
  if (block.type === "codeblock") el.textContent = rawCode((block.children ?? []).map((r) => (isChip(r) ? "" : r.text)).join(""));
  else appendRuns(el, block.children, token);
  ensureCaretSlot(el);
  return el;
}

export function renderBlocks(root: HTMLElement, blocks: readonly Block[], token: Token): void {
  root.replaceChildren(...blocks.map((b) => renderBlock(root.ownerDocument, b, token)));
}

// ---- DOM → blocks ----

const BLOCK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "HR", "TABLE", "UL", "OL", "LI", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "FIGURE", "ASIDE", "NAV", "DL", "DD", "DT"]);
const isBlockNode = (n: Node): n is Element => n.nodeType === 1 && BLOCK_TAGS.has((n as Element).tagName);

function marksFor(el: Element, marks: Partial<Marks>): Partial<Marks> {
  const tag = el.tagName;
  const next = { ...marks };
  if (tag === "STRONG" || tag === "B") next.bold = true;
  else if (tag === "EM" || tag === "I") next.italic = true;
  else if (tag === "U" || tag === "INS") next.underline = true;
  else if (tag === "S" || tag === "STRIKE" || tag === "DEL") next.strike = true;
  else if (tag === "CODE" || tag === "KBD" || tag === "TT" || tag === "SAMP") next.code = true;
  else if (tag === "A") {
    const href = normalizeLinkTarget(el.getAttribute("href"));
    if (href) next.link = href;
  }
  return next;
}

/**
 * Inline runs of an element. `opts.chip(img)` turns our image elements into chips (others are
 * dropped); `opts.foreign` collapses source whitespace like a browser would.
 */
export function runsOf(el: Element, opts: RunsOfOptions = {}): Run[] {
  const out: RunInput[] = [];
  const walk = (node: Node, marks: Partial<Marks>): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        // WebKit turns trailing spaces into NBSP while typing; notes never store them.
        let text = (child as Text).data.replace(ZWSP, "").replace(/\u00a0/g, " ");
        if (opts.foreign) text = text.replace(/[\t\n\r ]+/g, " ");
        if (text) out.push({ type: "text", text, ...marks });
      } else if (child.nodeType === 1) {
        if ((child as Element).classList?.contains("col-resize")) continue;
        if ((child as Element).tagName === "BR") out.push({ type: "text", text: "\n", ...marks });
        else if (isChipNode(child) || (child as Element).tagName === "IMG") {
          const chip = opts.chip?.(child as HTMLElement);
          if (chip) out.push(chip);
        } else if (isLinkChip(child) && !opts.foreign) {
          const link = normalizeLinkTarget(child.getAttribute("href"));
          const text = (child.textContent as string).replace(ZWSP, "");
          if (text) out.push({ type: "text", text, ...marks, link, linkChip: linkChipOf(child) });
        } else if (isBlockNode(child)) {
          if (out.length) out.push({ type: "text", text: "\n", ...marks });
          walk(child, marks);
        } else if ((child as Element).tagName !== "STYLE" && (child as Element).tagName !== "SCRIPT") walk(child, marksFor(child as Element, marks));
      }
    }
  };
  walk(el, {});
  const runs = normalizeRuns(out);
  const last = runs[runs.length - 1];
  if (last && !isChip(last) && last.text.endsWith("\n")) {
    last.text = last.text.replace(/\n+$/, "");
    if (!last.text) runs.pop();
  }
  if (opts.foreign && runs[0] && !isChip(runs[0])) {
    runs[0].text = runs[0].text.replace(/^ +/, "");
    if (!runs[0].text) runs.shift();
  }
  return runs;
}

function parseDatasetJson(raw: string | undefined): Fields | AssociatedFile[] | null {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed as Fields | AssociatedFile[] : null;
  } catch {
    return null;
  }
}

/**
 * Identifies one editor instance. Chips only resolve in the editor that rendered them: staged
 * names repeat between notes, so a shared token would show another note's image.
 */
export function createEditorToken(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The chip an editor image stands for, when it belongs to the note `token`. */
export function chipFromImage(img: HTMLElement, token: Token): Chip | null {
  if (!img.classList.contains("nchip") || !img.dataset.staged || (token != null && img.dataset.token !== token)) return null;
  const rawExtra = parseDatasetJson(img.dataset.extra);
  const extra = rawExtra && !Array.isArray(rawExtra) ? chipExtraFields(rawExtra) : undefined;
  const files = parseDatasetJson(img.dataset.files);
  const chip = makeImageChip({
    assetName: img.dataset.asset || "image.png",
    stagedName: img.dataset.staged,
    relPath: img.dataset.staged,
    width: Number(img.dataset.w) || 0,
    height: Number(img.dataset.h) || 0,
    sizeBytes: Number(img.dataset.size) || 0,
    media: img.dataset.media || "image",
    ...(Array.isArray(files) && files.length ? { files } : {}),
    ...(extra ? { extra } : {}),
  }, img.dataset.caption || "");
  if (img.dataset.nodeId) chip.id = img.dataset.nodeId;
  return chip;
}

function idOf(el: Element, assign: boolean): string {
  if ((el as HTMLElement).dataset?.id) return (el as HTMLElement).dataset.id as string;
  const id = makeBlockId();
  if (assign) (el as HTMLElement).dataset.id = id;
  return id;
}

function extraOf(el: Element): { extra?: Fields } {
  try { return (el as HTMLElement).dataset?.extra ? { extra: JSON.parse((el as HTMLElement).dataset.extra as string) as Fields } : {}; } catch { return {}; }
}

/**
 * Blocks of a container: the editor itself or a parsed paste. `assignIds` writes new ids back to
 * the elements so they stay stable between serializations.
 */
export function blocksFromDom(root: Element, { token = null, foreign = false, assignIds = false }: BlocksFromDomOptions = {}): Block[] {
  const blocks: Block[] = [];
  const opts: RunsOfOptions = { foreign, chip: (img) => chipFromImage(img, token) };
  let loose: ChildNode[] = [];

  const push = (block: Block): void => { blocks.push(block); };
  const flushLoose = (): void => {
    if (!loose.length) return;
    const holder = root.ownerDocument.createElement("p");
    loose.forEach((n) => holder.append(n.cloneNode(true)));
    loose = [];
    const children = runsOf(holder, opts);
    if (children.length || !foreign) push({ id: makeBlockId(), type: "paragraph", children });
  };

  const visit = (el: Element, indent: number, listType: "bullet" | "numbered" | null): void => {
    const tag = el.tagName;
    const type = blockTypeOf(el) as TextBlockType;
    if (tag === "UL" || tag === "OL") {
      for (const child of el.children) visit(child, indent, tag === "OL" ? "numbered" : "bullet");
      return;
    }
    if (tag === "LI") {
      const box = [...el.querySelectorAll("input")].find((n) => n.type === "checkbox" && n.closest("li") === el);
      const nestedLists = [...el.children].filter((n) => n.tagName === "UL" || n.tagName === "OL");
      const inner = el.cloneNode(true) as Element;
      [...inner.children].filter((n) => n.tagName === "UL" || n.tagName === "OL").forEach((n) => n.remove());
      const kind = box ? "check" : listType ?? "bullet";
      push({ id: makeBlockId(), type: kind, ...(indent ? { indent: Math.min(4, indent) } : {}), ...(kind === "check" ? { checked: (box as HTMLInputElement).checked || (box as HTMLInputElement).hasAttribute("checked") } : {}), children: runsOf(inner, opts) });
      for (const nested of nestedLists) visit(nested, indent + 1, nested.tagName === "OL" ? "numbered" : "bullet");
      return;
    }
    if (tag === "HR") return push({ id: idOf(el, assignIds), type: "divider", ...extraOf(el) });
    if (tag === "TABLE") {
      const rows = [...el.querySelectorAll("tr")].map((tr) => [...tr.children].map((cell) => runsOf(cell, opts)));
      if (rows.length) {
        const layout: Pick<TableBlock, "colWidths" | "cellWrap"> = {};
        if ((el as HTMLElement).dataset?.colWidths) {
          try {
            const parsed: unknown = JSON.parse((el as HTMLElement).dataset.colWidths as string);
            if (Array.isArray(parsed)) layout.colWidths = normalizeColumnWidths(parsed);
          } catch {}
        }
        if ((el as HTMLElement).dataset?.cellWrap === "wrap" || (el as HTMLElement).dataset?.cellWrap === "truncate") layout.cellWrap = (el as HTMLElement).dataset.cellWrap as "wrap" | "truncate";
        push({ id: idOf(el, assignIds), type: "table", rows, ...layout, ...extraOf(el) });
      }
      return;
    }
    if (tag === "PRE") {
      push({ id: idOf(el, assignIds), type: "codeblock", children: normalizeRuns([{ type: "text", text: codeText(el) }]), ...extraOf(el) });
      // An engine can join a paragraph with images into the code, which only holds text.
      const chips = runsOf(el, opts).filter(isChip);
      if (chips.length) push({ id: makeBlockId(), type: "paragraph", children: chips });
      return;
    }
    const hasBlockChildren = [...el.children].some(isBlockNode);
    if (hasBlockChildren && tag !== "BLOCKQUOTE") {
      const before = loose;
      loose = [];
      for (const child of el.childNodes) {
        if (isBlockNode(child)) { flushLoose(); visit(child, indent, listType); }
        else if (child.nodeType !== 3 || (child as Text).data.trim()) loose.push(child);
      }
      flushLoose();
      loose = before;
      return;
    }
    const base: {
      id: string;
      type: TextBlockType;
      extra?: Fields;
      level?: number;
      indent?: number;
      checked?: boolean;
    } = { id: idOf(el, assignIds), type, ...extraOf(el) };
    if (type === "heading") base.level = Number(tag.slice(1));
    if (LIST_TYPES.includes(type)) {
      const level = Number((el as HTMLElement).dataset.indent) || 0;
      if (level) base.indent = Math.min(4, level);
      if (type === "check") base.checked = (el as HTMLElement).dataset.checked === "true";
    }
    const children = runsOf(el, opts);
    if (foreign && !children.length && type === "paragraph") return;
    push({ ...base, children });
  };

  for (const node of root.childNodes) {
    if (isBlockNode(node)) {
      flushLoose();
      visit(node, 0, null);
    } else if (node.nodeType === 1 || (node.nodeType === 3 && ((node as Text).data.trim() || !foreign))) {
      if (node.nodeType === 3 && !(node as Text).data.replace(ZWSP, "").length) continue;
      loose.push(node);
    }
  }
  flushLoose();
  if (!blocks.length) blocks.push({ id: makeBlockId(), type: "paragraph", children: [] });
  return blocks;
}

/** Plain text of a block's runs, with chips as CHIP_CHAR (for live markdown checks). */
export const plainText = (runs: readonly Run[]): string => runs.map((r) => (isChip(r) ? CHIP_CHAR : r.text)).join("");

const isZwspOnly = (node: Node | null | undefined): node is Text => node?.nodeType === 3 && !(node as Text).data.replace(ZWSP, "").length;

/**
 * Finds an image or link chip immediately adjacent to `(container, offset)` inside `block` in direction
 * `dir` (-1 for Backspace, 1 for Delete), treating zero-width caret-slot text nodes as transparent.
 */
export function adjacentChip(block: Element | null | undefined, container: Node | null | undefined, offset: number, dir: number): HTMLElement | null {
  if (!block || !container || !block.contains(container)) return null;
  let cur: Node | null;
  if (container.nodeType === 3) {
    const slice = dir < 0 ? (container as Text).data.slice(0, offset) : (container as Text).data.slice(offset);
    if (slice.replace(ZWSP, "").length) return null;
    cur = container;
  } else {
    const child = dir < 0 ? container.childNodes[offset - 1] : container.childNodes[offset];
    if (child) return inspectNode(child, block, dir);
    cur = container;
  }
  while (cur && cur !== block) {
    const sib = dir < 0 ? cur.previousSibling : cur.nextSibling;
    if (sib) return inspectNode(sib, block, dir);
    cur = cur.parentNode;
  }
  return null;
}

function inspectNode(node: Node, block: Element, dir: number): HTMLElement | null {
  let cur: Node | null = node;
  while (cur) {
    if (isAtom(cur)) return cur;
    if (cur.nodeType === 3) {
      if (!isZwspOnly(cur)) return null;
    } else if (cur.nodeType === 1) {
      if ((cur as Element).tagName === "BR" || (cur as Element).tagName === "IMG") return null;
      const edge: ChildNode | null = dir < 0 ? (cur as Element).lastChild : (cur as Element).firstChild;
      if (edge) { cur = edge; continue; }
    }
    let next: ChildNode | null = dir < 0 ? cur.previousSibling : cur.nextSibling;
    while (!next && cur.parentNode && cur.parentNode !== block) {
      cur = cur.parentNode;
      next = dir < 0 ? cur.previousSibling : cur.nextSibling;
    }
    cur = next;
  }
  return null;
}

/** Removes `chip` from `block`, cleans up orphaned zero-width caret slots, and returns a caret spot. */
export function removeChipNode(chip: HTMLElement, block: Element): { node: Node; offset: number } {
  const prev = chip.previousSibling;
  const next = chip.nextSibling;
  let parent = chip.parentNode as Node;
  let index = [...parent.childNodes].indexOf(chip);
  chip.remove();
  // A chip can be the only content of a bold or italic element.
  while (parent !== block && !parent.childNodes.length) {
    const empty = parent as ChildNode;
    parent = empty.parentNode as Node;
    index = [...parent.childNodes].indexOf(empty);
    empty.remove();
  }
  if (isZwspOnly(prev) && !isAtom(prev.previousSibling)) prev.remove();
  if (isZwspOnly(next) && (!isAtom(next.nextSibling) || (prev?.parentNode && isZwspOnly(prev)))) next.remove();
  ensureCaretSlot(block);
  if (next?.parentNode && next.nodeType === 3) return { node: next, offset: 0 };
  if (prev?.parentNode && prev.nodeType === 3) return { node: prev, offset: (prev as Text).data.length };
  if (isEmptyBlock(block)) return { node: block, offset: 0 };
  return { node: parent, offset: Math.min(index, parent.childNodes.length) };
}

/** Replaces an element with its content. */
export function unwrap(el: Element): void {
  el.replaceWith(...el.childNodes);
}
