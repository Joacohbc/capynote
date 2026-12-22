// Contenteditable controller: selection, DOM blocks, editing commands, undo, paste/drop/copy
// and chips. It is host-agnostic and receives every host/core capability as a callback.
import {
  blockElement,
  blockTypeOf,
  blocksFromDom,
  chipElement,
  codeText,
  ensureCaretSlot,
  removeChipNode,
  renderBlocks,
} from "@/dom.js";
import { normalizeLinkTarget } from "@/doc.js";
import {
  AUTO_PAIRS,
  isOvertypeCloser,
  shouldAutoClose,
} from "@/editing.js";
import { chipInfo } from "@/media.js";
import { clearResizeFocus, handleTableTooltipHover, snapshotInnerHtml } from "@/tableDom.js";
import {
  currentCell,
  placeCaret,
  restoreSel,
  saveSel,
  selectionInside,
  topOf,
} from "@/editor/selection.js";
import { createBlockTools } from "@/editor/blocks.js";
import { createClipboardTools } from "@/editor/clipboard.js";
import { createImageTools } from "@/editor/images.js";
import { createTableTools } from "@/editor/tables.js";
import { createUndoStack } from "@/editor/undo.js";
import { isEditableDiagram } from "@/excalidraw/source.js";
import { mermaidCode } from "@/mermaid/source.js";
import { bindingOf, createShortcuts } from "@/shortcuts.js";

const MARK_COMMANDS = { bold: "bold", italic: "italic", underline: "underline", strike: "strikeThrough" };
const OWN_SHORTCUTS = new Set([
  "save", "undo", "redo", "pastePlain", "link", "clearFormatting",
  "bold", "italic", "underline", "strike", "code",
  "paragraph", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6",
  "bullet", "numbered", "check", "indent", "outdent",
]);
// The browser runs these by itself in an editable element when no action uses them.
const NATIVE_SHORTCUTS = new Set(["Mod+B", "Mod+I", "Mod+U", "Mod+Z", "Mod+Y", "Mod+Shift+Z"]);


export function createEditorController({
  root,
  token,
  readOnly: initialReadOnly = false,
  t,
  limits,
  thresholdWarnings,
  confirmThresholds: askConfirmThresholds,
  mediaDataFor,
  stageFile,
  pickFiles,
  readClipboardImage,
  readText,
  diagramFrom,
  importExcalidraw = null,
  onDiagramOpen = () => {},
  onChange = () => {},
  onNotice = () => {},
  onStateChange = () => {},
  onChipActivate = () => {},
  onPreview = () => {},
  onSave = () => {},
  openUrl = () => {},
  exportSelection = null,
  isBigImages = () => false,
  shortcuts = null,
}) {
  const view = root.ownerDocument.defaultView ?? globalThis;
  const activeShortcuts = shortcuts ?? createShortcuts(null);
  const undoStack = createUndoStack();
  let readOnly = initialReadOnly;
  function execCommand(command, showUi = false, value = null) {
    const doc = root.ownerDocument;
    if (typeof doc.execCommand !== "function") return false;
    const own = ["insertText", "insertLineBreak", "delete"].includes(command);
    const previous = ownCommand;
    if (own) ownCommand = true;
    try {
      return doc.execCommand(command, showUi, value);
    } finally {
      if (own) ownCommand = previous;
    }
  }
  function commandState(command) {
    const doc = root.ownerDocument;
    return typeof doc.queryCommandState === "function" ? doc.queryCommandState(command) : false;
  }
  let savedRange = null;
  let linkBar = null;
  let chipBar = null;
  let undoDepth = 0;
  let redoDepth = 0;
  let ownCommand = false;
  let pendingThreshold = false;
  let contentGeneration = 0;
  let active = { type: "paragraph", level: 0, bold: false, italic: false, underline: false, strike: false, code: false, link: false };
  let tableActive = false;
  let tableWrap = "wrap";
  let stopped = false;
  let loadedOnce = false;
  let resizeObserver = null;
  let resizeFrame = 0;
  const observedWidths = new WeakMap();

  function selection() {
    return selectionInside(root, view);
  }

  function saveRange() {
    const sel = selection();
    return sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  }

  function restoreRange(saved) {
    root?.focus();
    if (!saved) return;
    const sel = view.getSelection();
    sel.removeAllRanges();
    sel.addRange(saved);
  }

  function emitState() {
    onStateChange({
      active: { ...active },
      canUndo: undoDepth > 0,
      canRedo: redoDepth > 0,
      tableActive,
      tableWrap,
      linkBar: linkBar ? { url: linkBar.url, editing: linkBar.editing } : null,
      chipBar: chipBar
        ? {
          media: chipBar.img.dataset.media || "image",
          isDiagram: isEditableDiagram(chipInfo(chipBar.img)),
          isMermaid: mermaidCode(chipInfo(chipBar.img).extra) !== null,
          caption: chipBar.caption,
          name: chipBar.img.dataset.asset || chipBar.img.dataset.staged || "",
        }
        : null,
    });
  }

  function syncUndoFlags() {
    undoDepth = undoStack.canUndo ? 1 : 0;
    redoDepth = undoStack.canRedo ? 1 : 0;
  }

  // ---- document ----

  function blocks() {
    return blocksFromDom(root, { token, assignIds: true });
  }

  function getDoc(title, fallbackTitle = "Untitled Note") {
    return { title: title.trim() || fallbackTitle || "Untitled Note", blocks: blocks() };
  }

  function totalTextChars() {
    return root ? root.textContent.replace(/\u200b/g, "").length : 0;
  }

  async function confirmThresholds(warnings) {
    if (!warnings.length) return true;
    const saved = saveRange();
    const generation = contentGeneration;
    const ok = await askConfirmThresholds(warnings);
    // The note may have been replaced or become read-only while the question was open.
    if (!ok || readOnly || contentGeneration !== generation) return false;
    restoreRange(saved);
    return true;
  }

  function changed(label = "Editar") {
    if (readOnly) return;
    onChange(t(label));
  }

  function show(blocksToShow) {
    contentGeneration += 1;
    renderBlocks(root, blocksToShow, token);
    images.loadImages();
    decorate();
    decorateTables();
  }

  function load(doc, { recordUndo = loadedOnce } = {}) {
    if (recordUndo) record("load");
    else undoStack.clear();
    loadedOnce = true;
    show(doc?.blocks ?? []);
    syncUndoFlags();
    refreshState();
    return getDoc(doc?.title ?? "");
  }

  // ---- tables ----

  const tables = createTableTools({
    root,
    isReadOnly: () => readOnly,
    t,
    selection,
    saveSel: () => saveSel(root, view),
    restoreSel: (saved) => restoreSel(root, saved, view),
    placeCaret: (node, offset) => placeCaret(node, offset, view),
    currentCell: () => currentCell(root, view),
    record: (kind) => record(kind),
    changed: (label) => changed(label),
    refreshState: () => refreshState(),
    thresholdWarnings,
    confirmThresholds: (warnings) => confirmThresholds(warnings),
    onNotice,
    createParagraph: () => {
      const p = blockElement(root.ownerDocument, "paragraph");
      ensureCaretSlot(p);
      return p;
    },
  });

  let clipboard = null;
  const images = createImageTools({
    root,
    token,
    isReadOnly: () => readOnly,
    t,
    thresholdWarnings,
    confirmThresholds: (warnings) => confirmThresholds(warnings),
    mediaDataFor,
    stageFile,
    pickFiles,
    record: (kind) => record(kind),
    changed: (label) => changed(label),
    onNotice,
    insertFragment: (frag) => clipboard.insertFragment(frag),
    decorate,
    saveRange,
    restoreRange,
    importExcalidraw,
    contentGeneration: () => contentGeneration,
  });

  const blockTools = createBlockTools({
    root,
    token,
    thresholdWarnings,
    confirmThresholds: (warnings) => confirmThresholds(warnings),
    record: (kind) => record(kind),
    changed: (label) => changed(label),
    refreshState: () => refreshState(),
    decorateTables,
    placeCaretRoot,
    selection,
    saveSelRoot,
    restoreSelRoot,
    execCommand,
    isPaste,
    inCode,
  });

  clipboard = createClipboardTools({
    root,
    view,
    token,
    isReadOnly: () => readOnly,
    t,
    thresholdWarnings,
    confirmThresholds: (warnings) => confirmThresholds(warnings),
    record: (kind) => record(kind),
    changed: (label) => changed(label),
    onNotice,
    totalTextChars,
    execCommand,
    images,
    blockTools,
    selection,
    placeCaretRoot,
    decorate,
    isPaste,
    readClipboardImage,
    readText,
    diagramFrom,
    contentGeneration: () => contentGeneration,
    afterDelete: () => afterDelete(),
    saveRange,
    restoreRange,
    exportSelection,
  });

  function decorateTables() {
    if (!root) return;
    clearResizeFocus(root);
    tables.decorateTables();
  }

  // ---- paste decorations ----

  /** Big pastes are code blocks tagged `paste`; they fold. */
  function isPaste(el) {
    if (el?.tagName !== "PRE" || !el.dataset.extra) return false;
    try { return JSON.parse(el.dataset.extra).paste === true; } catch { return false; }
  }

  function kindLabel(media) {
    if (media === "video") return t("Video");
    if (media === "audio") return t("Audio");
    return t("Imagen");
  }

  function decorate() {
    for (const chip of root.querySelectorAll(".nchip")) {
      chip.dataset.kind = kindLabel(chip.dataset.media || "image");
    }
    for (const pre of root.querySelectorAll("pre[data-extra]")) {
      if (!isPaste(pre)) continue;
      const text = codeText(pre);
      const lines = text.split("\n").length;
      pre.dataset.lines = String(lines);
      pre.dataset.pasteLabel = t("Texto pegado");
      pre.dataset.linesLabel = t(lines === 1 ? "{n} línea" : "{n} líneas", { n: lines });
      pre.dataset.openHint = t("clic para ver");
      pre.title = pre.dataset.open === "true" ? "" : text.slice(0, 600);
      pre.contentEditable = pre.dataset.open === "true" ? "true" : "false";
    }
  }

  function togglePaste(pre) {
    if (pre.dataset.open === "true") delete pre.dataset.open;
    else pre.dataset.open = "true";
    decorate();
  }

  /** Redraws translated labels without touching the document or its undo history. */
  function refreshLabels() {
    if (root) decorate();
  }

  // ---- selection and caret ----

  function saveSelRoot() {
    return saveSel(root, view);
  }

  function restoreSelRoot(saved) {
    restoreSel(root, saved, view);
  }

  function placeCaretRoot(node, offset = 0) {
    placeCaret(node, offset, view);
  }

  // ---- undo ----

  function snapshot() {
    return { html: snapshotInnerHtml(root), sel: saveSelRoot() };
  }

  function record(kind) {
    undoStack.record(snapshot(), kind, Date.now());
    syncUndoFlags();
    emitState();
  }

  function apply(entry) {
    contentGeneration += 1;
    root.innerHTML = entry.html;
    setChipBar(null);
    root.focus();
    restoreSelRoot(entry.sel);
    images.loadImages();
    decorate();
    decorateTables();
    refreshState();
  }

  function undo() {
    if (readOnly) return;
    const current = snapshot();
    const entry = undoStack.undo(current);
    if (!entry) return;
    apply(entry);
    syncUndoFlags();
    changed("Deshacer");
    refreshState();
  }

  function redo() {
    if (readOnly) return;
    const current = snapshot();
    const entry = undoStack.redo(current);
    if (!entry) return;
    apply(entry);
    syncUndoFlags();
    changed("Rehacer");
    refreshState();
  }

  // ---- inline formatting ----

  function toggleMark(mark) {
    if (!selection()) root.focus();
    record("format");
    if (mark === "code") toggleCode();
    else execCommand(MARK_COMMANDS[mark]);
    refreshState();
    changed("Formato");
  }

  function unwrap(el) {
    el.replaceWith(...el.childNodes);
  }

  function toggleCode() {
    const sel = selection();
    if (!sel) return;
    const range = sel.getRangeAt(0);
    const inside = sel.anchorNode.parentElement?.closest("code");
    if (inside && root.contains(inside)) {
      unwrap(inside);
      return;
    }
    const code = root.ownerDocument.createElement("code");
    if (range.collapsed) {
      code.textContent = "\u200b";
      range.insertNode(code);
      placeCaretRoot(code.firstChild, 1);
      return;
    }
    const frag = range.extractContents();
    frag.querySelectorAll("code").forEach(unwrap);
    code.append(frag);
    range.insertNode(code);
    const sel2 = view.getSelection();
    sel2.removeAllRanges();
    const r = root.ownerDocument.createRange();
    r.selectNodeContents(code);
    sel2.addRange(r);
  }

  function clearFormatting() {
    if (!selection()) return;
    record("format");
    execCommand("removeFormat");
    execCommand("unlink");
    const range = selection().getRangeAt(0);
    for (const code of [...root.querySelectorAll("code")]) if (range.intersectsNode(code)) unwrap(code);
    refreshState();
    changed("Formato");
  }

  function openLinkBar() {
    const sel = selection();
    if (!sel) return;
    savedRange = sel.getRangeAt(0).cloneRange();
    const anchor = sel.anchorNode.parentElement?.closest("a");
    linkBar = { url: anchor?.getAttribute("href") ?? "https://", editing: Boolean(anchor) };
    emitState();
  }

  function setLinkUrl(url) {
    if (!linkBar) return;
    linkBar = { ...linkBar, url };
    emitState();
  }

  function cancelLinkBar() {
    linkBar = null;
    root.focus();
    emitState();
  }

  function applyLink() {
    const raw = linkBar?.url.trim();
    linkBar = null;
    if (!savedRange) return;
    root.focus();
    const sel = view.getSelection();
    sel.removeAllRanges();
    sel.addRange(savedRange);
    if (!raw || raw === "https://") {
      emitState();
      return;
    }
    const url = normalizeLinkTarget(raw);
    const anchor = savedRange.startContainer.parentElement?.closest("a");
    if (!url) {
      if (anchor && root.contains(anchor)) {
        record("format");
        unwrap(anchor);
        changed("Link");
      }
      emitState();
      return;
    }
    record("format");
    if (anchor && root.contains(anchor)) anchor.setAttribute("href", url);
    else if (savedRange.collapsed) {
      const a = root.ownerDocument.createElement("a");
      a.href = url;
      a.textContent = url;
      savedRange.insertNode(a);
      placeCaretRoot(a.parentNode, [...a.parentNode.childNodes].indexOf(a) + 1);
    } else execCommand("createLink", false, url);
    changed("Link");
    emitState();
  }

  function removeLink() {
    linkBar = null;
    if (!savedRange) {
      emitState();
      return;
    }
    const anchor = savedRange.startContainer.parentElement?.closest("a");
    if (!anchor || !root.contains(anchor)) {
      emitState();
      return;
    }
    record("format");
    unwrap(anchor);
    changed("Link");
    emitState();
  }

  // ---- chips ----

  function setChipBar(next) {
    if (chipBar?.img) chipBar.img.classList.remove("selected");
    chipBar = next;
    if (chipBar?.img) chipBar.img.classList.add("selected");
    emitState();
  }

  function selectChip(img) {
    root?.focus({ preventScroll: true });
    const range = root.ownerDocument.createRange();
    range.selectNode(img);
    const sel = view.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    setChipBar({ img, caption: img.dataset.caption ?? "" });
  }

  function setChipCaption(caption) {
    if (!chipBar) return;
    chipBar = { ...chipBar, caption };
    emitState();
  }

  function commitCaption() {
    if (!chipBar || readOnly) return;
    const { img, caption } = chipBar;
    if ((img.dataset.caption ?? "") === caption.trim()) return;
    record("caption");
    img.dataset.caption = caption.trim();
    img.title = caption.trim() || img.dataset.asset;
    img.alt = img.title || t("Imagen");
    changed("Pie de imagen");
  }

  function removeChip() {
    if (!chipBar || readOnly) return;
    const img = chipBar.img;
    const block = topOf(root, img);
    record("image");
    setChipBar(null);
    if (block) {
      const caret = removeChipNode(img, block);
      placeCaretRoot(caret.node, caret.offset);
    } else {
      img.remove();
    }
    changed("Quitar imagen");
  }

  /** Points a chip at another image and its associated data, as one undoable step. */
  function replaceChipImage(img, image) {
    if (readOnly || !root.contains(img)) return false;
    record("image");
    const next = chipElement(root.ownerDocument, { id: img.dataset.nodeId, image: { ...image, caption: img.dataset.caption } }, token);
    img.replaceWith(next);
    decorate();
    images.loadImages();
    selectChip(next);
    changed();
    return true;
  }

  async function openChip(img) {
    const info = chipInfo(img, [...root.querySelectorAll(".nchip")].indexOf(img));
    const { url } = await images.urlFor(img.dataset.staged).catch(() => ({ url: null }));
    if (!url) {
      onNotice(t("No se pudo leer el adjunto"));
      return;
    }
    onChipActivate({ ...info, url });
  }

  const MEDIA_LABEL = {
    get image() { return t("Imagen"); },
    get video() { return t("Video"); },
    get audio() { return t("Audio"); },
  };

  // The preview has a button, so it outlives the chip hover long enough to move the pointer to it.
  const PREVIEW_GRACE_MS = 150;
  let previewTimer = 0;

  function holdPreview() {
    clearTimeout(previewTimer);
    previewTimer = 0;
  }

  function releasePreview() {
    holdPreview();
    previewTimer = setTimeout(() => onPreview(null), PREVIEW_GRACE_MS);
  }

  function selectedChip() {
    if (!chipBar) return null;
    return chipInfo(chipBar.img, [...root.querySelectorAll(".nchip")].indexOf(chipBar.img));
  }

  async function showPreview(el) {
    const all = [...root.querySelectorAll(".nchip")];
    const info = chipInfo(el, all.indexOf(el));
    const rect = el.getBoundingClientRect();
    const { url } = await images.urlFor(info.staged).catch(() => ({ url: null }));
    if (!url || !el.matches(":hover")) return;
    holdPreview();
    const width = info.media === "audio" ? 300 : 420;
    const left = Math.max(8, Math.min(view.innerWidth - width - 8, rect.left));
    const below = view.innerHeight - rect.bottom > 320;
    onPreview({ ...info, url, width, left, top: below ? rect.bottom + 6 : null, bottom: below ? null : view.innerHeight - rect.top + 6 });
  }

  function onMouseOver(e) {
    handleTableTooltipHover(e);
    if (isBigImages()) return;
    const el = e.target.closest?.(".nchip");
    if (el) showPreview(el);
  }

  function onMouseOut(e) {
    handleTableTooltipHover(e);
    const el = e.target.closest?.(".nchip");
    if (el && !el.contains(e.relatedTarget)) releasePreview();
  }

  function listAttachments() {
    const pastes = [...root.querySelectorAll("pre[data-extra]")].filter(isPaste);
    return [
      ...[...root.querySelectorAll(".nchip")].map((el, index) => chipInfo(el, index)),
      ...pastes.map((el, index) => ({
        el,
        paste: true,
        n: index + 1,
        name: codeText(el).split("\n")[0].slice(0, 80),
        caption: "",
        lines: Number(el.dataset.lines) || 0,
      })),
    ];
  }

  function togglePasteItem(item) {
    if (item.paste && item.el.dataset.open !== "true") togglePaste(item.el);
  }

  function selectChipItem(item) {
    if (!item.paste) selectChip(item.el);
  }

  function focusRoot() {
    root.focus();
  }

  /** Saves the caret before an editor overlay opens and inserts one chip image there if still valid. */
  function beginChipInsertion() {
    const saved = saveRange();
    if (saved) {
      const caret = clipboard.keepCaret();
      return {
        stale: () => caret.stale(),
        insert: (image) => {
          if (caret.stale()) return false;
          caret.restore();
          return images.insertChipImage(image);
        },
        confirmFiles: (files) => confirmThresholds(images.stagedFileWarnings(files, 1)),
      };
    }
    const generation = contentGeneration;
    const stale = () => readOnly || contentGeneration !== generation;
    return {
      stale,
      insert: (image) => {
        if (stale()) return false;
        root.focus();
        const last = root.lastElementChild;
        if (last) placeCaretRoot(last, last.childNodes.length);
        return images.insertChipImage(image);
      },
      confirmFiles: (files) => confirmThresholds(images.stagedFileWarnings(files, 1)),
    };
  }

  // ---- input pipeline ----

  function inCode() {
    const sel = selection();
    const el = sel?.anchorNode?.nodeType === 1 ? sel.anchorNode : sel?.anchorNode?.parentElement;
    return Boolean(el?.closest("pre, code"));
  }

  function onBeforeInput(e) {
    if (ownCommand) return;
    const kind = e.inputType;
    if (kind === "historyUndo") {
      e.preventDefault();
      undo();
      return;
    }
    if (kind === "historyRedo") {
      e.preventDefault();
      redo();
      return;
    }
    if (kind === "insertParagraph") {
      e.preventDefault();
      return;
    }
    if (kind === "insertText" && pendingThreshold) {
      e.preventDefault();
      return;
    }
    if (kind === "insertText" && e.data) {
      const beforeChars = totalTextChars();
      const nextChars = beforeChars + e.data.length;
      if (nextChars > limits.maxTextChars) {
        const warnings = thresholdWarnings({ chars: beforeChars }, { chars: nextChars });
        if (warnings.length) {
          e.preventDefault();
          const saved = saveRange();
          pendingThreshold = true;
          void (async () => {
            try {
              const ok = await confirmThresholds(warnings);
              if (!ok) return;
              restoreRange(saved);
              record("type");
              execCommand("insertText", false, e.data);
              changed("Escribir");
            } catch {
            } finally {
              pendingThreshold = false;
              refreshState();
            }
          })();
          return;
        }
      }
    }
    if (kind === "insertText" && e.data && !inCode()) {
      const sel = selection();
      const node = sel?.anchorNode;
      if (sel?.isCollapsed && node?.nodeType === 3) {
        if (isOvertypeCloser(node.data, sel.anchorOffset, e.data)) {
          e.preventDefault();
          placeCaretRoot(node, sel.anchorOffset + 1);
          return;
        }
        if (AUTO_PAIRS[e.data] && shouldAutoClose(node.data, sel.anchorOffset, e.data)) {
          e.preventDefault();
          record("type");
          const at = sel.anchorOffset;
          node.insertData(at, e.data + AUTO_PAIRS[e.data]);
          placeCaretRoot(node, at + 1);
          changed("Escribir");
          return;
        }
      }
    }
    record(kind?.startsWith("delete") ? "delete" : "type");
  }

  function onInput(e) {
    decorate();
    if (ownCommand) {
      refreshState();
      return;
    }
    if (e.inputType === "insertText" && e.data) blockTools.liveMarkdown(e.data);
    if (e.inputType?.startsWith("delete")) {
      afterDelete();
    }
    changed(e.inputType?.startsWith("delete") ? "Borrar" : "Escribir");
    refreshState();
  }

  /** WebKit keeps the look of merged blocks with styled spans; doc.json has no place for them. */
  function cleanStyleSpans() {
    for (const span of [...root.querySelectorAll("span:not([class]), font")]) unwrap(span);
  }

  function afterDelete() {
    cleanStyleSpans();
    restoreEmptyRoot();
    if (chipBar && !chipBar.img.isConnected) setChipBar(null);
  }

  /** Engines may delete the last block; the editor always keeps one to type in. */
  function restoreEmptyRoot() {
    if (root.textContent.replace(/\u200b/g, "") || [...root.children].some((el) => el.tagName !== "BR")) return;
    const p = blockElement(root.ownerDocument, "paragraph");
    ensureCaretSlot(p);
    root.replaceChildren(p);
    placeCaretRoot(p, 0);
  }

  function runShortcut(action) {
    switch (action) {
      case "save": return onSave();
      case "undo": return undo();
      case "redo": return redo();
      case "pastePlain": return clipboard.pastePlain();
      case "bold": return toggleMark("bold");
      case "italic": return toggleMark("italic");
      case "underline": return toggleMark("underline");
      case "strike": return toggleMark("strike");
      case "code": return toggleMark("code");
      case "clearFormatting": return clearFormatting();
      case "link": return openLinkBar();
      case "paragraph": return blockTools.setBlockType("paragraph");
      case "heading1": return blockTools.setBlockType("heading", 1);
      case "heading2": return blockTools.setBlockType("heading", 2);
      case "heading3": return blockTools.setBlockType("heading", 3);
      case "heading4": return blockTools.setBlockType("heading", 4);
      case "heading5": return blockTools.setBlockType("heading", 5);
      case "heading6": return blockTools.setBlockType("heading", 6);
      case "bullet": return blockTools.setBlockType("bullet", 1, true);
      case "numbered": return blockTools.setBlockType("numbered", 1, true);
      case "check": return blockTools.setBlockType("check", 1, true);
      case "indent": return blockTools.indent(1);
      case "outdent": return blockTools.indent(-1);
      default: return undefined;
    }
  }

  function onKeyDown(e) {
    if (readOnly) {
      const isBrowserSave = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s";
      if (isBrowserSave || activeShortcuts.actionFor(e) === "save") e.preventDefault();
      return;
    }
    if (tables.handleTableResizeKey(e)) return;
    const action = activeShortcuts.actionFor(e);
    if (action) {
      if (!OWN_SHORTCUTS.has(action)) return;
      e.preventDefault();
      e.stopPropagation();
      runShortcut(action);
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && !e.altKey && !e.shiftKey && k === "v") clipboard.onPasteKey();
    if (ctrl && NATIVE_SHORTCUTS.has(bindingOf(e))) {
      e.preventDefault();
      return;
    }
    const run = (fn) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    const key = e.key;
    if (key === "Enter" && !ctrl && !e.altKey) return run(() => blockTools.enter(e));
    if ((key === "Tab" || e.code === "Tab" || key === "ISO_Left_Tab") && !ctrl && !e.altKey) return blockTools.tab(e);
    if ((key === "Backspace" || key === "Delete") && !ctrl && !e.altKey) {
      if (chipBar?.img?.isConnected) return run(removeChip);
      return key === "Backspace" ? blockTools.backspace(e) : blockTools.forwardDelete(e);
    }
  }

  function onMouseDown(e) {
    if (tables.startTableColumnDrag(e)) return;
    const img = e.target.closest?.(".nchip");
    if (img) {
      e.preventDefault();
      if (e.detail >= 2) openChip(img);
      else {
        selectChip(img);
        // Not on click: the chip bar that appears moves the chip away before the button is released.
        const info = selectedChip();
        if (!readOnly && e.button === 0 && isEditableDiagram(info)) onDiagramOpen(info);
      }
      return;
    }
    setChipBar(null);
    const pre = e.target.closest?.("pre");
    if (isPaste(pre) && (pre.dataset.open !== "true" || e.clientY - pre.getBoundingClientRect().top < 28)) {
      e.preventDefault();
      togglePaste(pre);
      return;
    }
    const item = e.target.closest?.('.nlist[data-type="check"]');
    if (!readOnly && item && e.target === item) {
      const rect = item.getBoundingClientRect();
      const pad = parseFloat(view.getComputedStyle(item).paddingLeft);
      if (e.clientX < rect.left + pad) {
        e.preventDefault();
        record("check");
        if (item.dataset.checked === "true") delete item.dataset.checked;
        else item.dataset.checked = "true";
        changed("Check");
      }
    }
  }

  function onClick(e) {
    const anchor = e.target.closest?.("a[href]");
    if (!anchor || !root.contains(anchor)) return;
    e.preventDefault();
    const shouldOpen = readOnly || e.ctrlKey || e.metaKey;
    if (!shouldOpen) return;
    const url = normalizeLinkTarget(anchor.getAttribute("href"));
    if (!url) return;
    try {
      Promise.resolve(openUrl(url)).catch((error) => onNotice(String(error)));
    } catch (error) {
      onNotice(String(error));
    }
  }

  function refreshState() {
    const sel = selection();
    if (!sel) return;
    const block = topOf(root, sel.anchorNode);
    const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const cell = currentCell(root, view);
    tableActive = Boolean(cell);
    if (cell) tableWrap = tables.currentTableWrap();
    active = {
      type: blockTypeOf(block) ?? "paragraph",
      level: block && /^H[1-6]$/.test(block.tagName) ? Number(block.tagName[1]) : 0,
      bold: commandState("bold"),
      italic: commandState("italic"),
      underline: commandState("underline"),
      strike: commandState("strikeThrough"),
      code: Boolean(el?.closest("code")),
      link: Boolean(el?.closest("a")),
    };
    emitState();
  }

  function onSelectionChange() {
    if (!selection()) return;
    refreshState();
    tables.rememberCursor();
  }

  function scheduleTableRefit() {
    if (resizeFrame) return;
    const raf = view.requestAnimationFrame ?? ((cb) => setTimeout(cb, 16));
    resizeFrame = raf(() => {
      resizeFrame = 0;
      tables.refitFittedTables();
    });
  }

  function startResizeObserver() {
    if (resizeObserver || typeof view.ResizeObserver === "undefined") return;
    resizeObserver = new view.ResizeObserver((entries) => {
      let resized = false;
      for (const entry of entries) {
        const width = entry.contentRect?.width ?? entry.target?.getBoundingClientRect?.().width ?? 0;
        const previous = observedWidths.get(entry.target);
        if (previous != null && Math.abs(previous - width) < 0.5) continue;
        observedWidths.set(entry.target, width);
        resized = true;
      }
      if (resized) scheduleTableRefit();
    });
    if (root) resizeObserver.observe(root);
  }

  function start() {
    root.ownerDocument.addEventListener("selectionchange", onSelectionChange);
    startResizeObserver();
  }

  function destroy() {
    stopped = true;
    holdPreview();
    contentGeneration += 1;
    root.ownerDocument.removeEventListener("selectionchange", onSelectionChange);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (resizeFrame) {
      const caf = view.cancelAnimationFrame ?? clearTimeout;
      caf(resizeFrame);
    }
    resizeFrame = 0;
    tables.destroy();
    images.dispose();
    if (chipBar?.img) chipBar.img.classList.remove("selected");
  }

  function focusFirstBlock() {
    root.focus();
    const first = root.firstElementChild;
    if (first) placeCaretRoot(first, 0);
  }

  function revealItem(item) {
    item.el.scrollIntoView({ block: "center" });
    root.focus();
    if (item.paste) togglePasteItem(item);
    else selectChipItem(item);
    item.el.classList.add("flash");
    setTimeout(() => item.el.classList.remove("flash"), 900);
  }

  function setTableChipState(next) {
    emitState();
  }

  function applyReadOnlyCursor() {
    refreshState();
  }

  // Keep `stopped` observable for tests that dispose and then dispatch input.
  function isStopped() {
    return stopped;
  }

  return {
    load,
    getDoc,
    blocks,
    focus: () => root.focus(),
    focusFirstBlock,
    undo,
    redo,
    setBlockType: (...args) => blockTools.setBlockType(...args),
    indent: (...args) => blockTools.indent(...args),
    toggleMark,
    clearFormatting,
    openLinkBar,
    setLinkUrl,
    applyLink,
    removeLink,
    cancelLinkBar,
    insertTable: () => blockTools.insertTable(),
    insertDivider: () => blockTools.insertDivider(),
    tableOp: (op) => tables.tableOp(op),
    toggleTableWrap: () => tables.toggleTableWrap(),
    focusColumnResize: () => tables.focusColumnResize(),
    decorateTables,
    pickImages: () => images.pickImages(),
    stageFiles: (files) => images.stageFiles(files),
    insertFiles: (files) => images.stageFiles(Array.isArray(files) ? files : (files ? [files] : [])),
    selectChip,
    setChipCaption,
    commitCaption,
    removeChip,
    replaceChipImage,
    beginChipInsertion,
    confirmFiles: (files) => images.confirmFiles(files),
    openChip,
    listAttachments,
    togglePasteItem,
    revealItem,
    focusRoot,
    refreshLabels,
    onBeforeInput,
    onInput,
    onKeyDown,
    onPaste: (e) => clipboard.onPaste(e),
    onCut: (e) => clipboard.onCut(e),
    onCopy: (e) => clipboard.onCopy(e),
    onMouseDown,
    onMouseOver,
    onMouseOut,
    holdPreview,
    releasePreview,
    selectedChip,
    onClick,
    onDoubleClick: (e) => tables.onTableDoubleClick(e),
    onDrop: (e) => clipboard.onDrop(e),
    start,
    destroy,
    setReadOnly: (value) => { readOnly = Boolean(value); },
    isStopped,
    applyReadOnlyCursor,
    setTableChipState,
    getState: () => ({
      active: { ...active },
      canUndo: undoDepth > 0,
      canRedo: redoDepth > 0,
      tableActive,
      tableWrap,
      linkBar: linkBar ? { ...linkBar } : null,
      chipBar: chipBar ? { media: chipBar.img.dataset.media || "image", caption: chipBar.caption, name: chipBar.img.dataset.asset || "" } : null,
    }),
    mediaLabel: (media) => MEDIA_LABEL[media] ?? MEDIA_LABEL.image,
  };
}
