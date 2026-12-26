// Block operations and live markdown for the contenteditable editor.
import {
  adjacentChip,
  appendRuns,
  blockElement,
  blockTypeOf,
  codeText,
  ensureCaretSlot,
  isEmptyBlock,
  isAtom,
  LIST_TYPES,
  rawCode,
  rawCodeText,
  removeChipNode,
  renderBlock,
  runsOf,
} from "@/editor/dom.ts";
import { createTableBlock } from "@/document/blocks.ts";
import { isChip } from "@/document/runs.ts";
import { detectInlineAutoformat, isEmptyAutoPair } from "@/editor/editing.ts";
import type { TextBlockType } from "@/document/model.ts";
import type { EditorServices } from "@/editor/types.ts";
import {
  atBlockStart,
  caretBlock,
  pointAt,
  selectedBlocks,
  textBeforeCaret,
  topOf,
} from "@/editor/selection.ts";

type BlockOptions = {
  level?: number;
  indent?: number;
  checked?: boolean;
};

type TriggerBlockType = "heading" | "bullet" | "numbered" | "check" | "quote";
type BlockTrigger = readonly [RegExp, (match: RegExpExecArray) => readonly [TriggerBlockType, BlockOptions]];

export function createBlockTools({
  root,
  token,
  thresholdWarnings,
  confirmThresholds,
  record,
  changed,
  refreshState,
  decorateTables,
  placeCaretRoot,
  selection,
  saveSelRoot,
  restoreSelRoot,
  execCommand,
  isPaste,
  inCode,
}: Pick<EditorServices, "root" | "token" | "thresholdWarnings" | "confirmThresholds" | "record" | "changed" | "refreshState" | "decorateTables" | "placeCaretRoot" | "selection" | "saveSelRoot" | "restoreSelRoot" | "execCommand" | "isPaste" | "inCode">) {
  const view = root.ownerDocument.defaultView ?? globalThis;
  const BLOCK_TRIGGERS: readonly BlockTrigger[] = [
    [/^(#{1,6}) $/, (m) => ["heading", { level: m[1].length }]],
    [/^[-*] $/, () => ["bullet", {}]],
    [/^1[.)] $/, () => ["numbered", {}]],
    [/^\[ ?\] $/, () => ["check", {}]],
    [/^\[[xX]\] $/, () => ["check", { checked: true }]],
    [/^> $/, () => ["quote", {}]],
  ];
  async function confirmBlockAddition(): Promise<boolean> {
    const before = root.children.length;
    const warnings = thresholdWarnings({ blocks: before }, { blocks: before + 1 });
    if (warnings.length && !(await confirmThresholds(warnings))) return false;
    return true;
  }

  function optionsOf(el: HTMLElement) {
    return {
      level: Number(el.tagName.slice(1)) || 1,
      indent: Number(el.dataset.indent) || 0,
      checked: el.dataset.checked === "true",
    };
  }

  function convert(el: HTMLElement, type: TextBlockType, opts: BlockOptions = {}): HTMLElement {
    if (type === "codeblock" && el.tagName === "PRE") return el;
    const doc = root.ownerDocument;
    const next = blockElement(doc, type, opts);
    if (el.dataset.id) next.dataset.id = el.dataset.id;
    if (el.dataset.extra) next.dataset.extra = el.dataset.extra;
    if (type === "codeblock") next.textContent = runsOf(el).map((r) => (!isChip(r) && r.linkChip && r.link) || (r.text ?? "")).join("");
    else if (el.tagName === "PRE") appendRuns(next, [{ type: "text", text: codeText(el) }], token);
    else next.append(...el.childNodes);
    ensureCaretSlot(next);
    el.replaceWith(next);
    if (type === "codeblock") keepChipsBelow(el, next);
    return next;
  }

  /** A code block only holds text, so the chips of the converted block go to a paragraph after it. */
  function keepChipsBelow(el: Element, code: Element): void {
    const chips = el.querySelectorAll(".nchip");
    if (!chips.length) return;
    const doc = root.ownerDocument;
    const holder = blockElement(doc, "paragraph");
    // The zero-width spaces let the caret rest around each chip in WebKit.
    for (const chip of chips) holder.append(doc.createTextNode("\u200b"), chip);
    holder.append(doc.createTextNode("\u200b"));
    code.after(holder);
  }

  /** Runs a conversion to code, asking first when the paragraphs it adds for the chips cross a threshold. */
  function withRoomForChips(blocks: readonly Element[], run: () => void): void {
    const added = blocks.filter((b) => b.querySelector(".nchip")).length;
    const before = root.children.length;
    const warnings = added ? thresholdWarnings({ blocks: before }, { blocks: before + added }) : [];
    if (!warnings.length) return run();
    void confirmThresholds(warnings).then((ok) => { if (ok) run(); });
  }

  /** Code has neither the chips nor the zero-width spaces that count in a saved point. */
  function codeOffset(block: Element, units: number): number {
    const range = root.ownerDocument.createRange();
    range.setStart(block, 0);
    range.setEnd(...pointAt(block, units));
    const before = range.cloneContents();
    // Code has no links, so a link chip leaves its address instead of its title.
    const addresses = [...before.querySelectorAll(".linkchip")].reduce((total, el) => total + (el.getAttribute("href") ?? "").length - 1, 0);
    return units + addresses - before.querySelectorAll(".nchip").length - ((before.textContent as string).match(/\u200b/g)?.length ?? 0);
  }

  function setBlockType(type: TextBlockType, level = 1, toggle = false): void {
    const selected = selectedBlocks(root, view).filter((b) => b.tagName !== "HR" && b.tagName !== "TABLE") as HTMLElement[];
    if (!selected.length) return;
    const allSame = selected.every((b) => blockTypeOf(b) === type && (type !== "heading" || Number(b.tagName[1]) === level));
    const target = toggle && allSame ? "paragraph" : type;
    const run = () => convertBlocks(selected, target, level);
    if (target === "codeblock") withRoomForChips(selected, run);
    else run();
  }

  function convertBlocks(selected: HTMLElement[], target: TextBlockType, level: number): void {
    const saved = saveSelRoot();
    record("format");
    for (const b of selected) {
      if (target === "codeblock" && b.tagName !== "PRE") {
        const at = [...root.children].indexOf(b);
        for (const point of [saved?.a, saved?.f]) if (point?.[0] === at) point[1] = codeOffset(b, point[1]);
      }
      const total = root.children.length;
      const next = convert(b, target, {
        level,
        indent: target === blockTypeOf(b) ? 0 : Number(b.dataset.indent) || 0,
      });
      if (root.children.length === total) continue;
      const index = [...root.children].indexOf(next);
      for (const point of [saved?.a, saved?.f]) if (point && point[0] > index) point[0] += 1;
    }
    restoreSelRoot(saved);
    refreshState();
    changed("Formato");
  }

  function indent(delta: number): boolean {
    const selected = selectedBlocks(root, view).filter((b) => LIST_TYPES.includes(blockTypeOf(b))) as HTMLElement[];
    if (!selected.length) return false;
    record("indent");
    for (const b of selected) {
      const next = Math.max(0, Math.min(4, (Number(b.dataset.indent) || 0) + delta));
      if (next) b.dataset.indent = String(next);
      else delete b.dataset.indent;
    }
    changed("Sangría");
    return true;
  }

  async function insertBlockAfter(after: Element | null, el: Element, { skipConfirm = false }: { skipConfirm?: boolean } = {}): Promise<Element | null> {
    if (!skipConfirm) {
      const before = root.children.length;
      const warnings = thresholdWarnings({ blocks: before }, { blocks: before + 1 });
      if (warnings.length && !(await confirmThresholds(warnings))) return null;
    }
    if (after) after.after(el);
    else root.append(el);
    return el;
  }

  function ensureParagraphAfter(el: Element): Element {
    if (el.nextElementSibling) return el.nextElementSibling;
    const p = blockElement(root.ownerDocument, "paragraph");
    ensureCaretSlot(p);
    el.after(p);
    return p;
  }

  function codeCaret(pre: Element, range: Range): { before: string; after: string } {
    const doc = root.ownerDocument;
    const beforeRange = doc.createRange();
    beforeRange.setStart(pre, 0);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const afterRange = doc.createRange();
    afterRange.setStart(range.endContainer, range.endOffset);
    afterRange.setEnd(pre, pre.childNodes.length);
    const rawBefore = rawCodeText(beforeRange.cloneContents());
    const rawAfter = rawCodeText(afterRange.cloneContents());
    const raw = rawBefore + rawAfter;
    const logical = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    const caret = Math.min(rawBefore.length, logical.length);
    return { before: logical.slice(0, caret), after: logical.slice(caret) };
  }

  function writeCodeText(pre: Element, text: string, caret: number): void {
    pre.textContent = rawCode(text);
    const node = pre.firstChild as Text | null;
    if (node) placeCaretRoot(node, Math.min(caret, node.data.length));
    else placeCaretRoot(pre, 0);
  }

  /** Inserts literal text in a PRE by editing the DOM: engines disagree on newlines in execCommand. */
  function insertCodeText(pre: Element, text: string): boolean {
    const sel = selection();
    if (!sel?.rangeCount) return false;
    let range = sel.getRangeAt(0);
    if (!pre.contains(range.startContainer)) return false;
    if (!range.collapsed) range = collapseSelection(sel);
    const { before, after } = codeCaret(pre, range);
    writeCodeText(pre, before + text + after, before.length + text.length);
    return true;
  }

  function collapseSelection(sel: Selection): Range {
    const range = sel.getRangeAt(0);
    // A cross-block deletion moves the range up to the root, so keep the original start.
    const { startContainer, startOffset } = range;
    const startBlock = topOf(root, startContainer);
    const endBlock = topOf(root, range.endContainer);
    range.deleteContents();
    if (startBlock && endBlock && startBlock !== endBlock && endBlock.tagName !== "TABLE" && isEmptyBlock(endBlock)) endBlock.remove();
    const caret = root.ownerDocument.createRange();
    caret.setStart(startContainer, startOffset);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
    return caret;
  }

  function atCodeExit(pre: Element, range: Range): boolean {
    const { before, after } = codeCaret(pre, range);
    return after === "" && before.endsWith("\n");
  }

  async function exitCode(pre: Element, range: Range): Promise<void> {
    const remaining = codeCaret(pre, range).before.replace(/\n$/, "");
    writeCodeText(pre, remaining, remaining.length);
    ensureCaretSlot(pre);
    const p = await insertBlockAfter(pre, blockElement(root.ownerDocument, "paragraph"), { skipConfirm: true });
    if (!p) return;
    ensureCaretSlot(p);
    placeCaretRoot(p, 0);
  }

  async function enter(e: KeyboardEvent): Promise<void> {
    let block = caretBlock(root, view) as HTMLElement | null;
    if (!block) return;
    const sel = selection() as Selection;
    const cell = (sel.anchorNode as Node).parentElement?.closest?.("td");
    if (e.shiftKey || cell) {
      record("enter");
      execCommand("insertLineBreak");
      changed("Salto");
      return;
    }
    const collapsed = sel.isCollapsed;
    const leavesFormat = collapsed && isEmptyBlock(block)
      && (LIST_TYPES.includes(blockTypeOf(block)) || ["quote", "heading"].includes(blockTypeOf(block)));
    const addsBlock = blockTypeOf(block) === "codeblock"
      ? collapsed && atCodeExit(block, sel.getRangeAt(0))
      : !leavesFormat;
    if (addsBlock) {
      const before = root.children.length;
      const warnings = thresholdWarnings({ blocks: before }, { blocks: before + 1 });
      if (warnings.length && !(await confirmThresholds(warnings))) return;
    }
    const activeSel = selection() ?? sel;
    record("enter");
    if (!activeSel.isCollapsed) {
      const caret = collapseSelection(activeSel);
      block = (topOf(root, caret.startContainer) as HTMLElement | null) ?? block;
    }
    const range = activeSel.getRangeAt(0);
    const type = blockTypeOf(block);
    if (type === "codeblock") {
      if (collapsed && atCodeExit(block, range)) await exitCode(block, range);
      else insertCodeText(block, "\n");
      changed("Salto");
      return;
    }
    if (leavesFormat) {
      if (LIST_TYPES.includes(type) && Number(block.dataset.indent)) indent(-1);
      else placeCaretRoot(convert(block, "paragraph"), 0);
      changed("Formato");
      return;
    }
    const tail = root.ownerDocument.createRange();
    tail.setStart(range.startContainer, range.startOffset);
    tail.setEnd(block, block.childNodes.length);
    const atEnd = !tail.toString().length && !tail.cloneContents().querySelector?.(".nchip, img");
    const nextType = LIST_TYPES.includes(type) || (type === "heading" && !atEnd) || type === "quote" ? type : "paragraph";
    const el = blockElement(root.ownerDocument, nextType, { ...optionsOf(block), checked: false });
    if (!(await insertBlockAfter(block, el, { skipConfirm: true }))) return;
    el.append(tail.extractContents());
    for (const node of [block, el]) {
      if (isEmptyBlock(node)) node.replaceChildren();
      ensureCaretSlot(node);
    }
    placeCaretRoot(el, 0);
    changed("Párrafo");
  }

  function deleteRangeWithChip(e: KeyboardEvent, block: Element, sel: Selection): boolean {
    const range = sel.getRangeAt(0);
    if (topOf(root, range.startContainer) !== block || topOf(root, range.endContainer) !== block) return false;
    if (!range.cloneContents().querySelector?.(".nchip, .linkchip")) return false;
    e.preventDefault();
    record("delete");
    range.deleteContents();
    ensureCaretSlot(block);
    changed("Borrar");
    return true;
  }

  /** Deletes the selection after a cut. Engines merge blocks well but handle chips poorly. */
  function cutSelection(): void {
    const sel = selection() as Selection;
    const range = sel.getRangeAt(0);
    const block = topOf(root, range.startContainer);
    const start = range.startContainer;
    const chip = start === range.endContainer && range.endOffset - range.startOffset === 1
      ? start.childNodes?.[range.startOffset]
      : null;
    const slot = (start.nodeType === 1 ? start as Element : start.parentElement as Element).closest("td") ?? (block as Element);
    if (block && isAtom(chip)) {
      const caret = removeChipNode(chip, slot);
      placeCaretRoot(caret.node, caret.offset);
    } else if (block && block === topOf(root, range.endContainer) && range.cloneContents().querySelector(".nchip, .linkchip")) {
      collapseSelection(sel);
      ensureCaretSlot(slot);
    } else if (!execCommand("delete")) {
      collapseSelection(sel);
    }
  }

  function deleteAdjacentChip(e: KeyboardEvent, block: Element, sel: Selection, dir: number): boolean {
    const chip = adjacentChip(block, sel.anchorNode, sel.anchorOffset, dir);
    if (!chip) return false;
    e.preventDefault();
    record("delete");
    const caret = removeChipNode(chip, block);
    placeCaretRoot(caret.node, caret.offset);
    changed("Borrar");
    return true;
  }

  function backspace(e: KeyboardEvent): void {
    const block = caretBlock(root, view) as HTMLElement | null;
    const sel = selection();
    if (!block || !sel) return;
    if (!sel.isCollapsed) {
      deleteRangeWithChip(e, block, sel);
      return;
    }
    const text = (sel.anchorNode as Node).nodeType === 3 ? (sel.anchorNode as Text).data : "";
    if (text && isEmptyAutoPair(text, sel.anchorOffset)) {
      e.preventDefault();
      record("delete");
      (sel.anchorNode as Text).deleteData(sel.anchorOffset - 1, 2);
      changed("Borrar");
      return;
    }
    if (deleteAdjacentChip(e, block, sel, -1)) return;
    if (!atBlockStart(root, block, view)) return;
    const type = blockTypeOf(block);
    if (type !== "paragraph" && type !== "table") {
      e.preventDefault();
      record("format");
      if (LIST_TYPES.includes(type) && Number(block.dataset.indent)) indent(-1);
      else placeCaretRoot(convert(block, "paragraph"), 0);
      changed("Formato");
      return;
    }
    const prev = block.previousElementSibling;
    if (prev?.tagName === "HR" || prev?.tagName === "TABLE" || (isPaste(prev) && (prev as HTMLElement).dataset.open !== "true")) {
      e.preventDefault();
      record("delete");
      if ((prev as HTMLElement).tagName !== "TABLE") (prev as HTMLElement).remove();
      else if (isEmptyBlock(block)) {
        block.remove();
        placeCaretRoot((prev as HTMLElement).querySelector("td:last-child") ?? (prev as HTMLElement), 0);
      }
      changed("Borrar");
    }
  }

  function forwardDelete(e: KeyboardEvent): void {
    const block = caretBlock(root, view);
    const sel = selection();
    if (!block || !sel) return;
    if (!sel.isCollapsed) {
      deleteRangeWithChip(e, block, sel);
      return;
    }
    deleteAdjacentChip(e, block, sel, 1);
  }

  function tab(e: KeyboardEvent): void {
    const block = caretBlock(root, view);
    if (!block) return;
    e.preventDefault();
    const sel = selection() as Selection;
    const cell = (sel.anchorNode as Node).parentElement?.closest?.<HTMLTableCellElement>("td") ?? ((sel.anchorNode as Node).nodeName === "TD" ? sel.anchorNode as HTMLTableCellElement : null);
    if (cell) {
      const cells = [...block.querySelectorAll("td")];
      const next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
      if (next) placeCaretRoot(next, 0);
      return;
    }
    if (indent(e.shiftKey ? -1 : 1)) return;
    if (blockTypeOf(block) === "codeblock") {
      record("type");
      if (!e.shiftKey) execCommand("insertText", false, "  ");
      else {
        const node = sel.anchorNode as Node;
        if (node.nodeType === 3) {
          const lineStart = (node as Text).data.lastIndexOf("\n", sel.anchorOffset - 1) + 1;
          const spaces = /^ {1,2}/.exec((node as Text).data.slice(lineStart))?.[0].length ?? 0;
          if (spaces) {
            (node as Text).deleteData(lineStart, spaces);
            placeCaretRoot(node, Math.max(lineStart, sel.anchorOffset - spaces));
          }
        }
      }
      changed("Sangría");
      return;
    }
    record("type");
    execCommand("insertText", false, "  ");
    changed("Escribir");
  }



  async function insertAfterCaret(el: Element, { skipConfirm = false }: { skipConfirm?: boolean } = {}): Promise<boolean> {
    const block = caretBlock(root, view) ?? root.lastElementChild;
    if (!(await insertBlockAfter(block, el, { skipConfirm }))) return false;
    const next = ensureParagraphAfter(el);
    if (block && isEmptyBlock(block) && blockTypeOf(block) === "paragraph") block.remove();
    placeCaretRoot(el.tagName === "TABLE" ? el.querySelector("td") as Element : next, 0);
    return true;
  }

  async function insertTable(): Promise<void> {
    if (!(await confirmBlockAddition())) return;
    record("table");
    await insertAfterCaret(renderBlock(root.ownerDocument, createTableBlock(3, 3), token), { skipConfirm: true });
    decorateTables();
    changed("Tabla");
  }

  async function insertDivider(): Promise<void> {
    if (!(await confirmBlockAddition())) return;
    record("divider");
    await insertAfterCaret(blockElement(root.ownerDocument, "divider"), { skipConfirm: true });
    changed("Divisor");
  }


  function liveMarkdown(typed: string): void {
    const block = caretBlock(root, view) as HTMLElement | null;
    const type = blockTypeOf(block) as TextBlockType | "table" | "divider";
    if (!block || (type !== "paragraph" && !LIST_TYPES.includes(type))) return inlineMarkdown(typed);
    const before = textBeforeCaret(root, block, view);
    for (const [re, make] of BLOCK_TRIGGERS) {
      const m = re.exec(before);
      if (!m) continue;
      const [nextType, opts] = make(m);
      if (nextType === type && !opts.checked) break;
      stripPrefix(block, before.length);
      placeCaretRoot(convert(block, nextType, { indent: Number(block.dataset.indent) || 0, ...opts }), 0);
      return;
    }
    if (type !== "paragraph") return inlineMarkdown(typed);
    if (before === "```" && typed === "`") {
      stripPrefix(block, 3);
      withRoomForChips([block], () => {
        placeCaretRoot(convert(block, "codeblock"), 0);
        changed("Formato");
      });
    } else if (before === "---" && typed === "-") {
      const hr = blockElement(root.ownerDocument, "divider");
      const onlyPrefix = (block.textContent as string).replace(/\u200b/g, "").trim() === "---";
      const beforeCount = root.children.length;
      const warnings = thresholdWarnings({ blocks: beforeCount }, { blocks: beforeCount + (onlyPrefix ? 0 : 1) });
      const run = () => {
        record("divider");
        stripPrefix(block, 3);
        if (isEmptyBlock(block)) block.replaceWith(hr);
        else block.before(hr);
        placeCaretRoot(ensureParagraphAfter(hr), 0);
        changed("Divisor");
      };
      if (!warnings.length) return run();
      confirmThresholds(warnings).then((ok) => { if (ok) run(); });
    } else inlineMarkdown(typed);
  }

  function stripPrefix(block: Element, units: number): void {
    const range = root.ownerDocument.createRange();
    range.setStart(block, 0);
    const [node, offset] = pointAt(block, units);
    range.setEnd(node, offset);
    range.deleteContents();
    ensureCaretSlot(block);
  }

  function inlineMarkdown(typed: string): void {
    const sel = selection();
    const node = sel?.anchorNode;
    if (!node || node.nodeType !== 3 || inCode()) return;
    const hit = detectInlineAutoformat((node as Text).data, (sel as Selection).anchorOffset, typed);
    if (!hit) return;
    const inner = (node as Text).data.slice(hit.start + hit.delim, hit.end - hit.delim);
    const range = root.ownerDocument.createRange();
    range.setStart(node, hit.start);
    range.setEnd(node, hit.end);
    range.deleteContents();
    const tag = ({ bold: "strong", italic: "em", strike: "s", code: "code" } as Record<string, string>)[hit.mark];
    const el = root.ownerDocument.createElement(tag);
    el.textContent = inner;
    range.insertNode(el);
    const after = root.ownerDocument.createTextNode("\u200b");
    el.after(after);
    placeCaretRoot(after, 1);
  }


  return {
    optionsOf,
    convert,
    setBlockType,
    indent,
    insertBlockAfter,
    ensureParagraphAfter,
    enter,
    insertCodeText,
    collapseSelection,
    cutSelection,
    backspace,
    forwardDelete,
    tab,
    insertAfterCaret,
    insertTable,
    insertDivider,
    liveMarkdown,
  };
}

export type BlockTools = ReturnType<typeof createBlockTools>;
