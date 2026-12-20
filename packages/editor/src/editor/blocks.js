// Block operations and live markdown for the contenteditable editor.
import {
  adjacentChip,
  appendRuns,
  blockElement,
  blockTypeOf,
  ensureCaretSlot,
  isEmptyBlock,
  LIST_TYPES,
  removeChipNode,
  renderBlock,
  runsOf,
} from "@/dom.js";
import { createTableBlock } from "@/doc.js";
import { detectInlineAutoformat, isEmptyAutoPair } from "@/editing.js";
import {
  atBlockStart,
  caretBlock,
  offsetIn,
  pointAt,
  selectedBlocks,
  textBeforeCaret,
  topOf,
  unitsOf,
} from "@/editor/selection.js";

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
}) {
  const view = root.ownerDocument.defaultView ?? globalThis;
  const BLOCK_TRIGGERS = [
    [/^(#{1,6}) $/, (m) => ["heading", { level: m[1].length }]],
    [/^[-*] $/, () => ["bullet", {}]],
    [/^1[.)] $/, () => ["numbered", {}]],
    [/^\[ ?\] $/, () => ["check", {}]],
    [/^\[[xX]\] $/, () => ["check", { checked: true }]],
    [/^> $/, () => ["quote", {}]],
  ];
  async function confirmBlockAddition() {
    const before = root.children.length;
    const warnings = thresholdWarnings({ blocks: before }, { blocks: before + 1 });
    if (warnings.length && !(await confirmThresholds(warnings))) return false;
    return true;
  }

  function optionsOf(el) {
    return {
      level: Number(el.tagName.slice(1)) || 1,
      indent: Number(el.dataset.indent) || 0,
      checked: el.dataset.checked === "true",
    };
  }

  function convert(el, type, opts = {}) {
    const doc = root.ownerDocument;
    const next = blockElement(doc, type, opts);
    if (el.dataset.id) next.dataset.id = el.dataset.id;
    if (el.dataset.extra) next.dataset.extra = el.dataset.extra;
    if (type === "codeblock") next.textContent = runsOf(el).map((r) => r.text ?? "").join("");
    else if (el.tagName === "PRE") appendRuns(next, [{ type: "text", text: el.textContent }], token);
    else next.append(...el.childNodes);
    ensureCaretSlot(next);
    el.replaceWith(next);
    return next;
  }

  function setBlockType(type, level = 1, toggle = false) {
    const selected = selectedBlocks(root, view).filter((b) => b.tagName !== "HR" && b.tagName !== "TABLE");
    if (!selected.length) return;
    const saved = saveSelRoot();
    record("format");
    const allSame = selected.every((b) => blockTypeOf(b) === type && (type !== "heading" || Number(b.tagName[1]) === level));
    const target = toggle && allSame ? "paragraph" : type;
    for (const b of selected) {
      convert(b, target, {
        level,
        indent: target === blockTypeOf(b) ? 0 : Number(b.dataset.indent) || 0,
      });
    }
    restoreSelRoot(saved);
    refreshState();
    changed("Formato");
  }

  function indent(delta) {
    const selected = selectedBlocks(root, view).filter((b) => LIST_TYPES.includes(blockTypeOf(b)));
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

  async function insertBlockAfter(after, el, { skipConfirm = false } = {}) {
    if (!skipConfirm) {
      const before = root.children.length;
      const warnings = thresholdWarnings({ blocks: before }, { blocks: before + 1 });
      if (warnings.length && !(await confirmThresholds(warnings))) return null;
    }
    if (after) after.after(el);
    else root.append(el);
    return el;
  }

  function ensureParagraphAfter(el) {
    if (el.nextElementSibling) return el.nextElementSibling;
    const p = blockElement(root.ownerDocument, "paragraph");
    ensureCaretSlot(p);
    el.after(p);
    return p;
  }

  async function enter(e) {
    const block = caretBlock(root, view);
    if (!block) return;
    const sel = selection();
    const cell = sel.anchorNode.parentElement?.closest?.("td");
    if (e.shiftKey || cell) {
      record("enter");
      execCommand("insertLineBreak");
      changed("Salto");
      return;
    }
    const type = blockTypeOf(block);
    const emptyList = isEmptyBlock(block) && (LIST_TYPES.includes(type) || type === "quote" || type === "heading");
    let addsBlock = false;
    if (type === "codeblock") {
      const atEnd = offsetIn(block, sel.anchorNode, sel.anchorOffset) >= unitsOf(block);
      addsBlock = atEnd && block.textContent.endsWith("\n");
    } else if (!emptyList) {
      addsBlock = true;
    }
    if (addsBlock) {
      const before = root.children.length;
      const warnings = thresholdWarnings({ blocks: before }, { blocks: before + 1 });
      if (warnings.length && !(await confirmThresholds(warnings))) return;
    }
    const activeSel = selection() ?? sel;
    record("enter");
    if (!activeSel.isCollapsed) activeSel.getRangeAt(0).deleteContents();
    if (type === "codeblock") {
      const live = selection() ?? activeSel;
      const text = block.textContent;
      const atEnd = offsetIn(block, live.anchorNode, live.anchorOffset) >= unitsOf(block);
      if (atEnd && text.endsWith("\n")) {
        block.textContent = text.replace(/\n$/, "");
        ensureCaretSlot(block);
        const p = await insertBlockAfter(block, blockElement(root.ownerDocument, "paragraph"), { skipConfirm: true });
        if (p) {
          ensureCaretSlot(p);
          placeCaretRoot(p, 0);
        }
      } else {
        execCommand("insertText", false, "\n");
      }
      changed("Salto");
      return;
    }
    if (emptyList) {
      if (LIST_TYPES.includes(type) && Number(block.dataset.indent)) indent(-1);
      else placeCaretRoot(convert(block, "paragraph"), 0);
      changed("Formato");
      return;
    }
    const live = selection() ?? activeSel;
    const range = live.getRangeAt(0);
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

  function deleteRangeWithChip(e, block, sel) {
    const range = sel.getRangeAt(0);
    if (topOf(root, range.startContainer) !== block || topOf(root, range.endContainer) !== block) return false;
    if (!range.cloneContents().querySelector?.(".nchip")) return false;
    e.preventDefault();
    record("delete");
    range.deleteContents();
    ensureCaretSlot(block);
    changed("Borrar");
    return true;
  }

  function deleteAdjacentChip(e, block, sel, dir) {
    const chip = adjacentChip(block, sel.anchorNode, sel.anchorOffset, dir);
    if (!chip) return false;
    e.preventDefault();
    record("delete");
    const caret = removeChipNode(chip, block);
    placeCaretRoot(caret.node, caret.offset);
    changed("Borrar");
    return true;
  }

  function backspace(e) {
    const block = caretBlock(root, view);
    const sel = selection();
    if (!block || !sel) return;
    if (!sel.isCollapsed) {
      deleteRangeWithChip(e, block, sel);
      return;
    }
    const text = sel.anchorNode.nodeType === 3 ? sel.anchorNode.data : "";
    if (text && isEmptyAutoPair(text, sel.anchorOffset)) {
      e.preventDefault();
      record("delete");
      sel.anchorNode.deleteData(sel.anchorOffset - 1, 2);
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
    if (prev?.tagName === "HR" || prev?.tagName === "TABLE" || (isPaste(prev) && prev.dataset.open !== "true")) {
      e.preventDefault();
      record("delete");
      if (prev.tagName !== "TABLE") prev.remove();
      else if (isEmptyBlock(block)) {
        block.remove();
        placeCaretRoot(prev.querySelector("td:last-child") ?? prev, 0);
      }
      changed("Borrar");
    }
  }

  function forwardDelete(e) {
    const block = caretBlock(root, view);
    const sel = selection();
    if (!block || !sel) return;
    if (!sel.isCollapsed) {
      deleteRangeWithChip(e, block, sel);
      return;
    }
    deleteAdjacentChip(e, block, sel, 1);
  }

  function tab(e) {
    const block = caretBlock(root, view);
    if (!block) return;
    e.preventDefault();
    const sel = selection();
    const cell = sel.anchorNode.parentElement?.closest?.("td") ?? (sel.anchorNode.nodeName === "TD" ? sel.anchorNode : null);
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
        const node = sel.anchorNode;
        if (node.nodeType === 3) {
          const lineStart = node.data.lastIndexOf("\n", sel.anchorOffset - 1) + 1;
          const spaces = /^ {1,2}/.exec(node.data.slice(lineStart))?.[0].length ?? 0;
          if (spaces) {
            node.deleteData(lineStart, spaces);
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



  async function insertAfterCaret(el, { skipConfirm = false } = {}) {
    const block = caretBlock(root, view) ?? root.lastElementChild;
    if (!(await insertBlockAfter(block, el, { skipConfirm }))) return false;
    const next = ensureParagraphAfter(el);
    if (block && isEmptyBlock(block) && blockTypeOf(block) === "paragraph") block.remove();
    placeCaretRoot(el.tagName === "TABLE" ? el.querySelector("td") : next, 0);
    return true;
  }

  async function insertTable() {
    if (!(await confirmBlockAddition())) return;
    record("table");
    await insertAfterCaret(renderBlock(root.ownerDocument, createTableBlock(3, 3), token), { skipConfirm: true });
    decorateTables();
    changed("Tabla");
  }

  async function insertDivider() {
    if (!(await confirmBlockAddition())) return;
    record("divider");
    await insertAfterCaret(blockElement(root.ownerDocument, "divider"), { skipConfirm: true });
    changed("Divisor");
  }


  function liveMarkdown(typed) {
    const block = caretBlock(root, view);
    const type = blockTypeOf(block);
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
      placeCaretRoot(convert(block, "codeblock"), 0);
    } else if (before === "---" && typed === "-") {
      const hr = blockElement(root.ownerDocument, "divider");
      const onlyPrefix = block.textContent.replace(/\u200b/g, "").trim() === "---";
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

  function stripPrefix(block, units) {
    const range = root.ownerDocument.createRange();
    range.setStart(block, 0);
    const [node, offset] = pointAt(block, units);
    range.setEnd(node, offset);
    range.deleteContents();
    ensureCaretSlot(block);
  }

  function inlineMarkdown(typed) {
    const sel = selection();
    const node = sel?.anchorNode;
    if (!node || node.nodeType !== 3 || inCode()) return;
    const hit = detectInlineAutoformat(node.data, sel.anchorOffset, typed);
    if (!hit) return;
    const inner = node.data.slice(hit.start + hit.delim, hit.end - hit.delim);
    const range = root.ownerDocument.createRange();
    range.setStart(node, hit.start);
    range.setEnd(node, hit.end);
    range.deleteContents();
    const tag = { bold: "strong", italic: "em", strike: "s", code: "code" }[hit.mark];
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
    backspace,
    forwardDelete,
    tab,
    insertAfterCaret,
    insertTable,
    insertDivider,
    liveMarkdown,
  };
}
