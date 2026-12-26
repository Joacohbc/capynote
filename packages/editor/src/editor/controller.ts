// Contenteditable controller: selection, DOM blocks, editing commands, undo, paste/drop/copy
// and chips. It is host-agnostic and receives every host/core capability as a callback.
import {
  adjacentChip,
  appendRuns,
  blockElement,
  blockTypeOf,
  blocksFromDom,
  chipElement,
  codeText,
  ensureCaretSlot,
  fillLinkChip,
  linkChipOf,
  isLinkChip,
  removeChipNode,
  renderBlocks,
} from "@/editor/dom.ts";
import { makeBlockId } from "@/document/blocks.ts";
import { normalizeLinkTarget } from "@/document/links.ts";
import {
  AUTO_PAIRS,
  isOvertypeCloser,
  shouldAutoClose,
} from "@/editor/editing.ts";
import { chipInfo } from "@/assets/media.ts";
import { IN_SELECTION_CLASS, clearResizeFocus, clearSelectionMarks, handleTableTooltipHover, snapshotInnerHtml } from "@/editor/tableDom.ts";
import {
  currentCell,
  placeCaret,
  restoreSel,
  saveSel,
  selectionInside,
  topOf,
  ensureChipSlots,
  pastSlot,
  pointBesideChip,
} from "@/editor/selection.ts";
import { createBlockTools } from "@/editor/blocks.ts";
import { createClipboardTools } from "@/editor/clipboard.ts";
import { createImageTools } from "@/editor/images.ts";
import { createTableTools } from "@/editor/tables.ts";
import { createUndoStack } from "@/editor/undo.ts";
import { isEditableDiagram } from "@/excalidraw/source.ts";
import { mermaidCode } from "@/mermaid/source.ts";
import { bindingOf, createShortcuts } from "@/preferences/shortcuts.ts";
import { linkTitle } from "@/editor/sites.ts";
import type { Limits, ThresholdWarning } from "carpinote-core-wasm";
import type { ConfirmFiles } from "@/annotate/session.ts";
import type { Block, Chip, ChipImage, Fields, LinkChip, NoteDoc, RunInput, TextBlockType } from "@/document/model.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { EditorServices, StageFileSource } from "@/editor/types.ts";
import type { ClipboardTools } from "@/editor/clipboard.ts";
import type { BlockTools } from "@/editor/blocks.ts";
import type { SavedSelection } from "@/editor/selection.ts";
import type { Shortcuts } from "@/preferences/shortcuts.ts";

const MARK_COMMANDS = { bold: "bold", italic: "italic", underline: "underline", strike: "strikeThrough" };
const OWN_SHORTCUTS = new Set([
  "save", "undo", "redo", "pastePlain", "link", "clearFormatting",
  "bold", "italic", "underline", "strike", "code",
  "paragraph", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6",
  "bullet", "numbered", "check", "indent", "outdent",
]);
// The browser runs these by itself in an editable element when no action uses them.
const NATIVE_SHORTCUTS = new Set<string | null>(["Mod+B", "Mod+I", "Mod+U", "Mod+Z", "Mod+Y", "Mod+Shift+Z"]);

export type EditorMark = "bold" | "italic" | "underline" | "strike" | "code";

export interface EditorActiveFormat {
  type: TextBlockType | "table" | "divider";
  level: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
}

export interface EditorLinkBar {
  url: string;
  editing: boolean;
  title: string;
  /** Icon chosen by hand; empty when the domain decides. */
  icon: string;
  chip: boolean;
  canBeChip: boolean;
  /** The bar belongs to a selected chip, so the editor keeps the focus. */
  selected: boolean;
}

export interface EditorChipBar {
  media: string;
  isDiagram?: boolean;
  isMermaid?: boolean;
  caption: string;
  name: string;
}

export interface EditorState {
  active: EditorActiveFormat;
  canUndo: boolean;
  canRedo: boolean;
  tableActive: boolean;
  tableWrap: "wrap" | "truncate";
  linkBar: EditorLinkBar | null;
  chipBar: EditorChipBar | null;
}

export type EditorChipActivation = ChipInfo & { url: string };

export type EditorPreview = ChipInfo & {
  url: string;
  width: number;
  left: number;
  top: number | null;
  bottom: number | null;
};

export type ChipAttachment = ChipInfo & { el: HTMLElement; paste?: undefined; lines?: undefined };

export interface PasteAttachment {
  el: HTMLElement;
  paste: true;
  id?: undefined;
  n: number;
  name: string;
  caption: string;
  lines: number;
}

export type AttachmentItem = ChipAttachment | PasteAttachment;

export interface ChipInsertion {
  stale(): boolean;
  insert(image: Partial<ChipImage> | null | undefined): boolean;
  confirmFiles: ConfirmFiles;
}

interface ChipBarSelection {
  img: HTMLElement & { alt?: string };
  caption: string;
}

interface UndoSnapshot {
  html: string;
  sel: SavedSelection | null;
}

export interface EditorControllerOptions {
  root: EditorServices["root"];
  token: EditorServices["token"];
  readOnly?: boolean;
  t: EditorServices["t"];
  limits: Limits;
  thresholdWarnings: EditorServices["thresholdWarnings"];
  confirmThresholds: EditorServices["confirmThresholds"];
  mediaDataFor: EditorServices["mediaDataFor"];
  stageFile: EditorServices["stageFile"];
  pickFiles: EditorServices["pickFiles"];
  readClipboardImage?: EditorServices["readClipboardImage"];
  readText?: EditorServices["readText"];
  diagramFrom?: EditorServices["diagramFrom"];
  importExcalidraw?: EditorServices["importExcalidraw"];
  onDiagramOpen?: (item: ChipInfo) => void;
  onChange?: (label: string) => void;
  onNotice?: (message: string) => void;
  onStateChange?: (state: EditorState) => void;
  onChipActivate?: (item: EditorChipActivation) => void;
  onPreview?: (preview: EditorPreview | null) => void;
  onSave?: () => void;
  openUrl?: (url: string) => void | Promise<void>;
  exportSelection?: EditorServices["exportSelection"];
  isBigImages?: () => boolean;
  isLinkChipOnPaste?: EditorServices["isLinkChipOnPaste"];
  shortcuts?: Shortcuts | null;
}

/** Chips and folded pastes. */
const UNSELECTABLE = '.nchip, .linkchip, pre[data-extra*=\'"paste":true\']:not([data-open="true"])';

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
  isLinkChipOnPaste = () => true,
  shortcuts = null,
}: EditorControllerOptions) {
  const view = root.ownerDocument.defaultView ?? globalThis;
  const activeShortcuts = shortcuts ?? createShortcuts(null);
  const undoStack = createUndoStack<UndoSnapshot>();
  let readOnly = initialReadOnly;
  function execCommand(command: string, showUi = false, value: string | null = null): boolean {
    const doc = root.ownerDocument;
    if (typeof doc.execCommand !== "function") return false;
    const own = ["insertText", "insertLineBreak", "delete"].includes(command);
    const previous = ownCommand;
    if (own) ownCommand = true;
    try {
      return doc.execCommand(command, showUi, value as string);
    } finally {
      if (own) ownCommand = previous;
    }
  }
  function commandState(command: string): boolean {
    const doc = root.ownerDocument;
    return typeof doc.queryCommandState === "function" ? doc.queryCommandState(command) : false;
  }
  let savedRange: Range | null = null;
  let linkBar: EditorLinkBar | null = null;
  /** Link chip whose bar is open. */
  let linkChip: HTMLAnchorElement | null = null;
  let crossedChip: HTMLElement | null = null;
  /** The selected link chip as it was, once the open bar has changed it. */
  let linkChipBefore: { title: string; chip: LinkChip } | null = null;
  let chipBar: ChipBarSelection | null = null;
  let undoDepth = 0;
  let redoDepth = 0;
  let ownCommand = false;
  let pendingThreshold = false;
  let contentGeneration = 0;
  let active: EditorActiveFormat = { type: "paragraph", level: 0, bold: false, italic: false, underline: false, strike: false, code: false, link: false };
  let tableActive = false;
  let tableWrap: "wrap" | "truncate" = "wrap";
  let stopped = false;
  let loadedOnce = false;
  let resizeObserver: ResizeObserver | null = null;
  let resizeFrame = 0;
  const observedWidths = new WeakMap<Element, number>();

  function selection(): Selection | null {
    return selectionInside(root, view);
  }

  function saveRange(): Range | null {
    const sel = selection();
    return sel?.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  }

  function restoreRange(saved: Range | null): void {
    root?.focus();
    if (!saved) return;
    const sel = view.getSelection() as Selection;
    sel.removeAllRanges();
    sel.addRange(saved);
  }

  function emitState(): void {
    onStateChange({
      active: { ...active },
      canUndo: undoDepth > 0,
      canRedo: redoDepth > 0,
      tableActive,
      tableWrap,
      linkBar: linkBar ? { ...linkBar } : null,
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

  function syncUndoFlags(): void {
    undoDepth = undoStack.canUndo ? 1 : 0;
    redoDepth = undoStack.canRedo ? 1 : 0;
  }

  // ---- document ----

  function blocks(): Block[] {
    return blocksFromDom(root, { token, assignIds: true });
  }

  /** The selected content, or the whole note when nothing is selected. */
  function getExportDoc(title: string, fallbackTitle: string): NoteDoc {
    const sel = selection();
    const doc = getDoc(title, fallbackTitle);
    if (!sel?.rangeCount || sel.isCollapsed) return doc;
    const holder = root.ownerDocument.createElement("div");
    holder.append(sel.getRangeAt(0).cloneContents());
    return { title: doc.title, blocks: blocksFromDom(holder, { token }) };
  }

  function getDoc(title: string, fallbackTitle = "Untitled Note"): NoteDoc {
    return { title: title.trim() || fallbackTitle || "Untitled Note", blocks: blocks() };
  }

  function totalTextChars(): number {
    return root ? (root.textContent as string).replace(/\u200b/g, "").length : 0;
  }

  async function confirmThresholds(warnings: ThresholdWarning[]): Promise<boolean> {
    if (!warnings.length) return true;
    const saved = saveRange();
    const generation = contentGeneration;
    const ok = await askConfirmThresholds(warnings);
    // The note may have been replaced or become read-only while the question was open.
    if (!ok || readOnly || contentGeneration !== generation) return false;
    restoreRange(saved);
    return true;
  }

  function changed(label = "Editar"): void {
    if (readOnly) return;
    onChange(t(label));
  }

  function show(blocksToShow: readonly Block[]): void {
    contentGeneration += 1;
    renderBlocks(root, blocksToShow, token);
    ensureChipSlots(root);
    images.loadImages();
    decorate();
    decorateTables();
  }

  function load(doc: Partial<NoteDoc> | null | undefined, { recordUndo = loadedOnce }: { recordUndo?: boolean } = {}): NoteDoc {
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

  let clipboard: ClipboardTools | null = null;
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
    insertFragment: (frag) => (clipboard as ClipboardTools).insertFragment(frag),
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
    isLinkChipOnPaste,
  });

  function decorateTables() {
    if (!root) return;
    clearResizeFocus(root);
    tables.decorateTables();
  }

  // ---- paste decorations ----

  /** Big pastes are code blocks tagged `paste`; they fold. */
  function isPaste(el: Element | null | undefined): el is HTMLElement {
    if (el?.tagName !== "PRE" || !(el as HTMLElement).dataset.extra) return false;
    try { return (JSON.parse((el as HTMLElement).dataset.extra as string) as Fields).paste === true; } catch { return false; }
  }

  function kindLabel(media: string): string {
    if (media === "video") return t("Video");
    if (media === "audio") return t("Audio");
    return t("Imagen");
  }

  function decorate(): void {
    for (const chip of root.querySelectorAll<HTMLElement>(".nchip")) {
      chip.dataset.kind = kindLabel(chip.dataset.media || "image");
    }
    for (const pre of root.querySelectorAll<HTMLElement>("pre[data-extra]")) {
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

  function togglePaste(pre: HTMLElement): void {
    if (pre.dataset.open === "true") delete pre.dataset.open;
    else pre.dataset.open = "true";
    decorate();
  }

  /** Redraws translated labels without touching the document or its undo history. */
  function refreshLabels(): void {
    if (root) decorate();
  }

  // ---- selection and caret ----

  function saveSelRoot(): SavedSelection | null {
    return saveSel(root, view);
  }

  function restoreSelRoot(saved: SavedSelection | null): void {
    restoreSel(root, saved, view);
  }

  function placeCaretRoot(node: Node, offset = 0): void {
    placeCaret(node, offset, view);
  }

  // ---- undo ----

  function snapshot(): UndoSnapshot {
    return { html: snapshotInnerHtml(root), sel: saveSelRoot() };
  }

  function record(kind: string): void {
    undoStack.record(snapshot(), kind, Date.now());
    syncUndoFlags();
    emitState();
  }

  function apply(entry: UndoSnapshot): void {
    contentGeneration += 1;
    root.innerHTML = entry.html;
    for (const el of root.querySelectorAll(".linkchip.selected")) el.classList.remove("selected");
    linkChip = null;
    linkChipBefore = null;
    linkBar = null;
    setChipBar(null);
    root.focus();
    restoreSelRoot(entry.sel);
    images.loadImages();
    decorate();
    decorateTables();
    refreshState();
  }

  function undo(): void {
    if (readOnly) return;
    const current = snapshot();
    const entry = undoStack.undo(current);
    if (!entry) return;
    apply(entry);
    syncUndoFlags();
    changed("Deshacer");
    refreshState();
  }

  function redo(): void {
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

  function toggleMark(mark: EditorMark): void {
    if (!selection()) root.focus();
    record("format");
    if (mark === "code") toggleCode();
    else execCommand(MARK_COMMANDS[mark]);
    refreshState();
    changed("Formato");
  }

  function unwrap(el: Element): void {
    el.replaceWith(...el.childNodes);
  }

  function toggleCode(): void {
    const sel = selection();
    if (!sel) return;
    const range = sel.getRangeAt(0);
    const inside = (sel.anchorNode as Node).parentElement?.closest("code");
    if (inside && root.contains(inside)) {
      unwrap(inside);
      return;
    }
    const code = root.ownerDocument.createElement("code");
    if (range.collapsed) {
      code.textContent = "\u200b";
      range.insertNode(code);
      placeCaretRoot(code.firstChild as Node, 1);
      return;
    }
    const frag = range.extractContents();
    frag.querySelectorAll("code").forEach(unwrap);
    code.append(frag);
    range.insertNode(code);
    const sel2 = view.getSelection() as Selection;
    sel2.removeAllRanges();
    const r = root.ownerDocument.createRange();
    r.selectNodeContents(code);
    sel2.addRange(r);
  }

  function clearFormatting(): void {
    if (!selection()) return;
    record("format");
    unwrapLinkChips();
    execCommand("removeFormat");
    execCommand("unlink");
    const range = (selection() as Selection).getRangeAt(0);
    for (const code of [...root.querySelectorAll("code")]) if (range.intersectsNode(code)) unwrap(code);
    refreshState();
    changed("Formato");
  }

  function openLinkBar(): void {
    const sel = selection();
    if (!sel) return;
    const chip = linkChip?.isConnected ? linkChip : linkChipBesideCaret(sel);
    if (chip) {
      selectLinkChip(chip);
      // Opened to edit it, so the bar takes the focus; with a click, the keys still act on the chip.
      linkBar = { ...(linkBar as unknown as EditorLinkBar), selected: false };
      emitState();
      return;
    }
    savedRange = sel.getRangeAt(0).cloneRange();
    const anchor = (sel.anchorNode as Node).parentElement?.closest("a");
    const range = savedRange;
    const canBeChip = !inCode() && slotOf(range.startContainer) === slotOf(range.endContainer)
      && !range.cloneContents().querySelector(".nchip, .linkchip");
    linkBar = {
      url: anchor?.getAttribute("href") ?? "https://",
      editing: Boolean(anchor),
      title: (anchor?.textContent ?? range.toString()).replace(/\u200b/g, ""),
      icon: "",
      chip: false,
      canBeChip,
      selected: false,
    };
    emitState();
  }

  /** Between two chips, the one that the arrows have just crossed. */
  function linkChipBesideCaret(sel: Selection): HTMLAnchorElement | null {
    if (!sel.isCollapsed || !sel.anchorNode) return null;
    const { anchorNode, anchorOffset } = sel;
    const slot = slotOf(anchorNode);
    const beside = [-1, 1].map((dir) => adjacentChip(slot, anchorNode, anchorOffset, dir)).filter(isLinkChip);
    return beside.find((chip) => chip === crossedChip) ?? beside[0] ?? null;
  }

  /** The table cell or the block that holds a node. */
  function slotOf(node: Node): Element | null {
    const element = node.nodeType === 1 ? node as Element : node.parentElement;
    return element?.closest("td") ?? topOf(root, node);
  }

  function updateLinkBar(change: Partial<Pick<EditorLinkBar, "url" | "title" | "icon" | "chip">>): void {
    if (!linkBar) return;
    linkBar = { ...linkBar, ...change };
    if (change.title !== undefined || change.icon !== undefined) showInLinkChip(linkBar);
    emitState();
  }

  /** Shows the title and the icon while they are chosen; a half-written address waits to be applied. */
  function showInLinkChip(bar: EditorLinkBar): void {
    if (readOnly || !linkChip?.isConnected) return;
    if (!linkChipBefore) {
      record("format");
      linkChipBefore = { title: linkChip.textContent ?? "", chip: linkChipOf(linkChip) };
    }
    const run = newLinkChip(bar, linkChip.getAttribute("href") as string, linkChipOf(linkChip));
    drawLinkChip(run.text, run.linkChip as LinkChip);
  }

  function drawLinkChip(title: string, chip: LinkChip): void {
    const el = linkChip as HTMLAnchorElement;
    fillLinkChip(el, title, el.getAttribute("href") as string, chip);
    el.classList.add("selected");
    changed("Link");
  }

  function setLinkUrl(url: string): void {
    updateLinkBar({ url });
  }

  function cancelLinkBar(): void {
    if (linkChipBefore && linkChip?.isConnected) {
      drawLinkChip(linkChipBefore.title, linkChipBefore.chip);
      undoStack.dropLast();
      syncUndoFlags();
    }
    const chip = linkChip;
    closeLinkBar();
    root.focus();
    // Otherwise the chip stays selected, and typing would replace it.
    if (chip?.isConnected) placeCaretRoot(...pointBesideChip(chip, 1));
    emitState();
  }

  function closeLinkBar(): void {
    linkChip?.classList.remove("selected");
    linkChip = null;
    linkChipBefore = null;
    linkBar = null;
  }

  // ---- link chips ----

  function selectLinkChip(el: HTMLAnchorElement): void {
    setChipBar(null);
    closeLinkBar();
    root.focus({ preventScroll: true });
    const range = root.ownerDocument.createRange();
    range.selectNode(el);
    const sel = view.getSelection() as Selection;
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
    linkChip = el;
    el.classList.add("selected");
    const { icon } = linkChipOf(el);
    linkBar = {
      url: el.getAttribute("href") ?? "",
      editing: true,
      title: el.textContent ?? "",
      icon: typeof icon === "string" ? icon : "",
      chip: true,
      canBeChip: true,
      selected: true,
    };
    emitState();
  }

  /** Puts the caret after `node`, in the text slot that keeps it out of a chip. */
  function caretAfter(node: Node): void {
    const parent = node.parentNode as Node;
    placeCaretRoot(parent, [...parent.childNodes].indexOf(node as ChildNode) + 1);
  }

  function replaceWithRun(el: Element, run: RunInput): void {
    const fragment = root.ownerDocument.createDocumentFragment();
    appendRuns(fragment, [run], token);
    const last = fragment.lastChild as ChildNode;
    el.replaceWith(fragment);
    caretAfter(last);
  }

  function newLinkChip(bar: EditorLinkBar, url: string, previous: LinkChip = {}): Exclude<RunInput, Chip> {
    const { icon: _previousIcon, ...rest } = previous;
    return { type: "text", text: bar.title.trim() || linkTitle(url), link: url, linkChip: { ...rest, ...(bar.icon ? { icon: bar.icon } : {}) } };
  }

  /** Saves the open bar of a chip: as a chip, or as a plain link when it was turned off. */
  function applyToLinkChip(el: HTMLAnchorElement, bar: EditorLinkBar): void {
    const url = normalizeLinkTarget(bar.url);
    if (!url) {
      onNotice(t("Solo se admiten direcciones http, https y mailto"));
      return;
    }
    const run = newLinkChip(bar, url, linkChipOf(el));
    if (!bar.chip) delete run.linkChip;
    // What the bar already changed is part of the same undo step.
    const isRecorded = linkChipBefore !== null;
    closeLinkBar();
    root.focus();
    if (!isRecorded) record("format");
    replaceWithRun(el, run);
    changed("Link");
    emitState();
  }

  function removeLinkChip(): void {
    if (!linkChip || readOnly) return;
    const el = linkChip;
    record("delete");
    closeLinkBar();
    const caret = removeChipNode(el, slotOf(el) as Element);
    placeCaretRoot(caret.node, caret.offset);
    changed("Borrar");
    emitState();
  }

  /** Browsers would leave the icon behind when they remove or change a link that is a chip. */
  function unwrapLinkChips(): void {
    const range = selection()?.getRangeAt(0);
    if (!range) return;
    for (const el of root.querySelectorAll(".linkchip")) {
      if (range.intersectsNode(el)) el.replaceWith(root.ownerDocument.createTextNode(el.textContent as string));
    }
  }

  function applyLink(): void {
    if (readOnly) return;
    const bar = linkBar;
    if (bar && linkChip?.isConnected) return applyToLinkChip(linkChip, bar);
    const raw = bar?.url.trim();
    closeLinkBar();
    if (!savedRange) return;
    root.focus();
    const sel = view.getSelection() as Selection;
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
    if (bar?.chip && bar.canBeChip) {
      const run = newLinkChip(bar, url);
      if (anchor && root.contains(anchor)) replaceWithRun(anchor, run);
      else void (clipboard as ClipboardTools).insertBlocks([{ id: makeBlockId(), type: "paragraph", children: [run] }], { skipConfirm: true });
      changed("Link");
      emitState();
      return;
    }
    unwrapLinkChips();
    if (anchor && root.contains(anchor)) anchor.setAttribute("href", url);
    else if (savedRange.collapsed) {
      const a = root.ownerDocument.createElement("a");
      a.href = url;
      a.textContent = url;
      savedRange.insertNode(a);
      placeCaretRoot((a.parentNode as Node), [...(a.parentNode as Node).childNodes].indexOf(a) + 1);
    } else execCommand("createLink", false, url);
    changed("Link");
    emitState();
  }

  function removeLink(): void {
    if (readOnly) return;
    if (linkChip?.isConnected) {
      const el = linkChip;
      closeLinkBar();
      root.focus();
      record("format");
      // The name can be only part of the address, which would be lost.
      replaceWithRun(el, { type: "text", text: el.getAttribute("href") as string });
      changed("Link");
      emitState();
      return;
    }
    closeLinkBar();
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

  function setChipBar(next: ChipBarSelection | null): void {
    if (chipBar?.img) chipBar.img.classList.remove("selected");
    chipBar = next;
    if (chipBar?.img) chipBar.img.classList.add("selected");
    emitState();
  }

  function selectChip(img: HTMLElement): void {
    closeLinkBar();
    root?.focus({ preventScroll: true });
    const range = root.ownerDocument.createRange();
    range.selectNode(img);
    const sel = view.getSelection() as Selection;
    sel.removeAllRanges();
    sel.addRange(range);
    setChipBar({ img, caption: img.dataset.caption ?? "" });
  }

  function setChipCaption(caption: string): void {
    if (!chipBar) return;
    chipBar = { ...chipBar, caption };
    emitState();
  }

  function commitCaption(): void {
    if (!chipBar || readOnly) return;
    const { img, caption } = chipBar;
    if ((img.dataset.caption ?? "") === caption.trim()) return;
    record("caption");
    img.dataset.caption = caption.trim();
    img.title = caption.trim() || img.dataset.asset as string;
    img.alt = img.title || t("Imagen");
    changed("Pie de imagen");
  }

  function removeChip(): void {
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

  function openLinkTarget(link: string | null | undefined): void {
    const url = normalizeLinkTarget(link);
    if (!url) return;
    try {
      Promise.resolve(openUrl(url)).catch((error) => onNotice(String(error)));
    } catch (error) {
      onNotice(String(error));
    }
  }

  /** Points a chip at another image and its associated data, as one undoable step. */
  function replaceChipImage(img: HTMLElement, image: Partial<ChipImage>): boolean {
    if (readOnly || !root.contains(img)) return false;
    record("image");
    const next = chipElement(root.ownerDocument, { id: img.dataset.nodeId, image: { ...image, caption: img.dataset.caption } } as Chip, token);
    img.replaceWith(next);
    decorate();
    images.loadImages();
    selectChip(next);
    changed();
    return true;
  }

  async function openChip(img: HTMLElement): Promise<void> {
    const info = chipInfo(img, [...root.querySelectorAll<HTMLElement>(".nchip")].indexOf(img));
    const { url } = await images.urlFor(img.dataset.staged as string).catch(() => ({ url: null }));
    if (!url) {
      onNotice(t("No se pudo leer el adjunto"));
      return;
    }
    onChipActivate({ ...info, url });
  }

  const MEDIA_LABEL: Record<string, string> = {
    get image() { return t("Imagen"); },
    get video() { return t("Video"); },
    get audio() { return t("Audio"); },
  };

  // The preview has a button, so it outlives the chip hover long enough to move the pointer to it.
  const PREVIEW_GRACE_MS = 150;
  let previewTimer = 0;

  function holdPreview(): void {
    clearTimeout(previewTimer);
    previewTimer = 0;
  }

  function releasePreview(): void {
    holdPreview();
    previewTimer = setTimeout(() => onPreview(null), PREVIEW_GRACE_MS);
  }

  function selectedChip(): ChipInfo | null {
    if (!chipBar) return null;
    return chipInfo(chipBar.img, [...root.querySelectorAll<HTMLElement>(".nchip")].indexOf(chipBar.img));
  }

  async function showPreview(el: HTMLElement): Promise<void> {
    const all = [...root.querySelectorAll<HTMLElement>(".nchip")];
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

  function onMouseOver(e: MouseEvent): void {
    handleTableTooltipHover(e);
    if (isBigImages()) return;
    const el = (e.target as Element).closest?.<HTMLElement>(".nchip");
    if (el) showPreview(el);
  }

  function onMouseOut(e: MouseEvent): void {
    handleTableTooltipHover(e);
    const el = (e.target as Element).closest?.<HTMLElement>(".nchip");
    if (el && !el.contains(e.relatedTarget as Node | null)) releasePreview();
  }

  function listAttachments(): AttachmentItem[] {
    const pastes = [...root.querySelectorAll<HTMLElement>("pre[data-extra]")].filter(isPaste);
    return [
      ...[...root.querySelectorAll<HTMLElement>(".nchip")].map((el, index) => chipInfo(el, index) as ChipAttachment),
      ...pastes.map((el, index): PasteAttachment => ({
        el,
        paste: true,
        n: index + 1,
        name: codeText(el).split("\n")[0].slice(0, 80),
        caption: "",
        lines: Number(el.dataset.lines) || 0,
      })),
    ];
  }

  function togglePasteItem(item: AttachmentItem): void {
    if (item.paste && item.el.dataset.open !== "true") togglePaste(item.el);
  }

  function selectChipItem(item: AttachmentItem): void {
    if (!item.paste) selectChip(item.el);
  }

  function focusRoot(): void {
    root.focus();
  }

  /** Saves the caret before an editor overlay opens and inserts one chip image there if still valid. */
  function beginChipInsertion(): ChipInsertion {
    const saved = saveRange();
    if (saved) {
      const caret = (clipboard as ClipboardTools).keepCaret();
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

  function inCode(): boolean {
    const sel = selection();
    const el = sel?.anchorNode?.nodeType === 1 ? (sel.anchorNode as Element) : sel?.anchorNode?.parentElement;
    return Boolean(el?.closest("pre, code"));
  }

  function onBeforeInput(e: InputEvent): void {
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
        if (isOvertypeCloser((node as Text).data, sel.anchorOffset, e.data)) {
          e.preventDefault();
          placeCaretRoot(node, sel.anchorOffset + 1);
          return;
        }
        if (AUTO_PAIRS[e.data] && shouldAutoClose((node as Text).data, sel.anchorOffset, e.data)) {
          e.preventDefault();
          record("type");
          const at = sel.anchorOffset;
          (node as Text).insertData(at, e.data + AUTO_PAIRS[e.data]);
          placeCaretRoot(node, at + 1);
          changed("Escribir");
          return;
        }
      }
    }
    record(kind?.startsWith("delete") ? "delete" : "type");
  }

  function onInput(e: InputEvent): void {
    decorate();
    const block = topOf(root, selection()?.anchorNode);
    if (block) ensureChipSlots(block);
    if (ownCommand) {
      refreshState();
      return;
    }
    if (e.inputType === "insertText" && e.data) blockTools.liveMarkdown(e.data);
    if (e.inputType?.startsWith("delete")) {
      afterDelete();
    }
    dropLostLinkChip();
    changed(e.inputType?.startsWith("delete") ? "Borrar" : "Escribir");
    refreshState();
  }

  /** WebKit keeps the look of merged blocks with styled spans; doc.json has no place for them. */
  function cleanStyleSpans(): void {
    for (const span of [...root.querySelectorAll("span:not([class]), font")]) unwrap(span);
  }

  function afterDelete(): void {
    cleanStyleSpans();
    restoreEmptyRoot();
    if (chipBar && !chipBar.img.isConnected) setChipBar(null);
    dropLostLinkChip();
  }

  function dropLostLinkChip(): void {
    if (!linkChip || linkChip.isConnected) return;
    closeLinkBar();
    emitState();
  }

  /** Engines may delete the last block; the editor always keeps one to type in. */
  function restoreEmptyRoot(): void {
    if ((root.textContent as string).replace(/\u200b/g, "") || [...root.children].some((el) => el.tagName !== "BR")) return;
    const p = blockElement(root.ownerDocument, "paragraph");
    ensureCaretSlot(p);
    root.replaceChildren(p);
    placeCaretRoot(p, 0);
  }

  function runShortcut(action: string) {
    switch (action) {
      case "save": return onSave();
      case "undo": return undo();
      case "redo": return redo();
      case "pastePlain": return (clipboard as ClipboardTools).pastePlain();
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

  function onKeyDown(e: KeyboardEvent): void {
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
    if (ctrl && !e.altKey && !e.shiftKey && k === "v") (clipboard as ClipboardTools).onPasteKey();
    if (ctrl && NATIVE_SHORTCUTS.has(bindingOf(e))) {
      e.preventDefault();
      return;
    }
    const run = (fn: () => void): void => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    const key = e.key;
    if (key === "Enter" && !ctrl && !e.altKey) return run(() => blockTools.enter(e));
    if ((key === "Tab" || e.code === "Tab" || key === "ISO_Left_Tab") && !ctrl && !e.altKey) return blockTools.tab(e);
    if ((key === "Backspace" || key === "Delete") && !ctrl && !e.altKey) {
      if (chipBar?.img?.isConnected) return run(removeChip);
      if (linkChip?.isConnected) return run(removeLinkChip);
      return key === "Backspace" ? blockTools.backspace(e) : blockTools.forwardDelete(e);
    }
    if ((key === "ArrowLeft" || key === "ArrowRight") && !ctrl && !e.altKey) moveBesideChip(e, key === "ArrowLeft" ? -1 : 1);
  }

  /** A chip is one step for the arrows, also at the edge of its line. */
  function moveBesideChip(e: KeyboardEvent, dir: number): void {
    const sel = selection();
    if (!sel?.focusNode) return;
    const clicked = chipBar?.img ?? linkChip;
    if (!e.shiftKey && !clicked && !sel.isCollapsed) return;
    const place = currentCell(root, view) ?? topOf(root, sel.focusNode);
    const chip = clicked && !e.shiftKey ? clicked : adjacentChip(place, sel.focusNode, sel.focusOffset, dir);
    const [node, offset] = chip ? pointBesideChip(chip, dir) : [sel.focusNode, pastSlot(sel.focusNode, sel.focusOffset, dir)];
    crossedChip = chip;
    if (chip) e.preventDefault();
    else if (offset === sel.focusOffset) return;
    if (clicked) {
      setChipBar(null);
      closeLinkBar();
    }
    if (e.shiftKey) sel.extend(node, offset);
    else placeCaretRoot(node, offset);
    refreshState();
  }

  function onMouseDown(e: MouseEvent): void {
    if (tables.startTableColumnDrag(e)) return;
    const img = (e.target as Element).closest?.<HTMLElement>(".nchip");
    if (img) {
      e.preventDefault();
      if (e.detail >= 2) openChip(img);
      else {
        selectChip(img);
        // Not on click: the chip bar that appears moves the chip away before the button is released.
        const info = selectedChip();
        if (!readOnly && e.button === 0 && isEditableDiagram(info)) onDiagramOpen(info as ChipInfo);
      }
      return;
    }
    const link = (e.target as Element).closest?.<HTMLAnchorElement>(".linkchip");
    if (link && !readOnly) {
      e.preventDefault();
      if (e.button === 0 && !e.ctrlKey && !e.metaKey) selectLinkChip(link);
      return;
    }
    if (linkChip) closeLinkBar();
    setChipBar(null);
    const pre = (e.target as Element).closest?.<HTMLElement>("pre");
    if (isPaste(pre) && (pre.dataset.open !== "true" || e.clientY - pre.getBoundingClientRect().top < 28)) {
      e.preventDefault();
      togglePaste(pre);
      return;
    }
    const item = (e.target as Element).closest?.<HTMLElement>('.nlist[data-type="check"]');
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

  function onClick(e: MouseEvent): void {
    const anchor = (e.target as Element).closest?.("a[href]");
    if (!anchor || !root.contains(anchor)) return;
    e.preventDefault();
    const shouldOpen = readOnly || e.ctrlKey || e.metaKey;
    if (!shouldOpen) return;
    openLinkTarget(anchor.getAttribute("href"));
  }

  function refreshState(): void {
    const sel = selection();
    if (!sel) return;
    const block = topOf(root, sel.anchorNode);
    const el = (sel.anchorNode as Node).nodeType === 1 ? (sel.anchorNode as Element) : (sel.anchorNode as Node).parentElement;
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

  /** Marks what is inside the selected text but the browser does not highlight. */
  function markSelection(sel: Selection | null): void {
    clearSelectionMarks(root);
    if (!sel || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    for (const el of root.querySelectorAll(UNSELECTABLE)) {
      if (!el.classList.contains("selected") && range.intersectsNode(el)) el.classList.add(IN_SELECTION_CLASS);
    }
  }

  function onSelectionChange(): void {
    const sel = selection();
    markSelection(sel);
    if (!sel) return;
    if (linkChip && (sel.isCollapsed || !sel.getRangeAt(0).intersectsNode(linkChip))) closeLinkBar();
    refreshState();
    tables.rememberCursor();
  }

  function scheduleTableRefit(): void {
    if (resizeFrame) return;
    const raf = view.requestAnimationFrame ?? ((cb: FrameRequestCallback) => setTimeout(cb, 16));
    resizeFrame = raf(() => {
      resizeFrame = 0;
      tables.refitFittedTables();
    });
  }

  function startResizeObserver(): void {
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

  function start(): void {
    root.ownerDocument.addEventListener("selectionchange", onSelectionChange);
    startResizeObserver();
  }

  function destroy(): void {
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

  function focusFirstBlock(): void {
    root.focus();
    const first = root.firstElementChild;
    if (first) placeCaretRoot(first, 0);
  }

  function revealItem(item: AttachmentItem): void {
    item.el.scrollIntoView({ block: "center" });
    root.focus();
    if (item.paste) togglePasteItem(item);
    else selectChipItem(item);
    item.el.classList.add("flash");
    setTimeout(() => item.el.classList.remove("flash"), 900);
  }

  function setTableChipState(next: unknown): void {
    emitState();
  }

  function applyReadOnlyCursor(): void {
    refreshState();
  }

  // Keep `stopped` observable for tests that dispose and then dispatch input.
  function isStopped(): boolean {
    return stopped;
  }

  return {
    load,
    getDoc,
    getExportDoc,
    blocks,
    focus: () => root.focus(),
    focusFirstBlock,
    undo,
    redo,
    setBlockType: (...args: Parameters<BlockTools["setBlockType"]>) => blockTools.setBlockType(...args),
    indent: (...args: Parameters<BlockTools["indent"]>) => blockTools.indent(...args),
    toggleMark,
    clearFormatting,
    openLinkBar,
    setLinkUrl,
    updateLinkBar,
    applyLink,
    removeLink,
    openLink: () => openLinkTarget(linkBar?.url),
    cancelLinkBar,
    insertTable: () => blockTools.insertTable(),
    insertDivider: () => blockTools.insertDivider(),
    tableOp: (op: string) => tables.tableOp(op),
    toggleTableWrap: () => tables.toggleTableWrap(),
    focusColumnResize: () => tables.focusColumnResize(),
    decorateTables,
    pickImages: () => images.pickImages(),
    stageFiles: (files: Parameters<typeof images.stageFiles>[0]) => images.stageFiles(files),
    insertFiles: (files: StageFileSource | readonly StageFileSource[] | null | undefined) => images.stageFiles(Array.isArray(files) ? files : (files ? [files] : [])),
    selectChip,
    setChipCaption,
    commitCaption,
    removeChip,
    replaceChipImage,
    beginChipInsertion,
    confirmFiles: (files: Parameters<typeof images.confirmFiles>[0]) => images.confirmFiles(files),
    openChip,
    listAttachments,
    togglePasteItem,
    revealItem,
    focusRoot,
    refreshLabels,
    onBeforeInput,
    onInput,
    onKeyDown,
    onPaste: (e: ClipboardEvent) => (clipboard as ClipboardTools).onPaste(e),
    onCut: (e: ClipboardEvent) => (clipboard as ClipboardTools).onCut(e),
    onCopy: (e: ClipboardEvent) => (clipboard as ClipboardTools).onCopy(e),
    onMouseDown,
    onMouseOver,
    onMouseOut,
    holdPreview,
    releasePreview,
    selectedChip,
    onClick,
    onDoubleClick: (e: MouseEvent) => tables.onTableDoubleClick(e),
    onDrop: (e: DragEvent) => (clipboard as ClipboardTools).onDrop(e),
    start,
    destroy,
    setReadOnly: (value: boolean) => { readOnly = Boolean(value); },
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
    mediaLabel: (media: string) => MEDIA_LABEL[media] ?? MEDIA_LABEL.image,
  };
}

export type EditorController = ReturnType<typeof createEditorController>;
