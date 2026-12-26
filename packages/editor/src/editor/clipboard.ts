// Paste, copy and drop handling for the contenteditable editor.
import {
  appendRuns,
  blockElement,
  blockTypeOf,
  blocksFromDom,
  isAtom,
  isEmptyBlock,
  renderBlock,
} from "@/editor/dom.ts";
import { makeBlockId } from "@/document/blocks.ts";
import { parseMarkdownToBlocks, serializeToMarkdown } from "@/document/markdown.ts";
import { isChip, makeNodeId } from "@/document/runs.ts";
import { collectPayloadAssets } from "@/document/payload.ts";
import { planPaste } from "@/editor/editing.ts";
import { clearResizeFocus, clearSelectionMarks, keepLeadingNewlines } from "@/editor/tableDom.ts";
import { caretBlock, topOf } from "@/editor/selection.ts";
import { mermaidCandidate } from "@/mermaid/source.ts";
import { addressTarget, linkAddresses, pastedLinkRun } from "@/editor/pasteLinks.ts";
import type { ClipboardImage } from "@/host.ts";
import type { ThresholdFile, ThresholdWarning } from "carpinote-core-wasm";
import type { Block, RunInput, TableBlock, TextBlock } from "@/document/model.ts";
import type { EditorServices } from "@/editor/types.ts";

// Marks our own copied HTML; its value is the token of the editor it came from.
const CLIP_ATTRIBUTE = "data-carpinote-clip";
const PASTE_COLLAPSE_LINES = 8;
const PASTE_COLLAPSE_CHARS = 1200;

type InputTextBlock = Omit<TextBlock, "children"> & { children: RunInput[] };
type InputBlock = Exclude<Block, TextBlock> | InputTextBlock;
type DropDetail = { files?: FileList | File[]; dataTransfer?: DataTransfer | null };
type DropEventShape = Omit<DragEvent, "detail"> & {
  detail?: number | DropDetail | null;
  files?: FileList | File[];
};
type ClipboardFile = Omit<File, "bytes">;

function normalizePlainNewlines(text: string | null | undefined): string {
  return String(text ?? "").replace(/\r\n?/g, "\n");
}

/** Splits plain clipboard text into the literal lines that become paragraphs. */
export function splitPlainLines(text: string | null | undefined): string[] {
  const normalized = normalizePlainNewlines(text);
  if (!normalized) return [];
  if (!normalized.includes("\n")) return [normalized];
  return normalized.split("\n").filter((line) => line.trim().length > 0);
}

function runsIn(blocks: readonly InputBlock[]): RunInput[] {
  return blocks.flatMap((block) => ((block as TableBlock).rows ? (block as TableBlock).rows.flat(2) : (block as TextBlock).children ?? []));
}

export function createClipboardTools({
  root,
  view,
  token,
  isReadOnly = () => false,
  t,
  thresholdWarnings,
  confirmThresholds,
  record,
  changed,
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
  readText = () => Promise.reject(new Error("clipboard text is unavailable")),
  diagramFrom = () => Promise.resolve(undefined),
  contentGeneration = () => 0,
  afterDelete = () => {},
  saveRange = () => null,
  restoreRange = () => {},
  exportSelection = null,
  isLinkChipOnPaste = () => true,
}: Pick<EditorServices, "root" | "view" | "token" | "t" | "thresholdWarnings" | "confirmThresholds" | "record" | "changed" | "onNotice" | "totalTextChars" | "execCommand" | "images" | "blockTools" | "selection" | "placeCaretRoot" | "decorate" | "isPaste"> & Partial<Pick<EditorServices, "isReadOnly" | "readClipboardImage" | "readText" | "diagramFrom" | "contentGeneration" | "afterDelete" | "saveRange" | "restoreRange" | "exportSelection" | "isLinkChipOnPaste">>) {

  function insertFragment(frag: DocumentFragment): void {
    let sel = selection();
    if (!sel) {
      const last = root.lastElementChild as Element;
      placeCaretRoot(last, last.childNodes.length);
      sel = view.getSelection() as Selection;
    }
    const range = sel.isCollapsed ? sel.getRangeAt(0) : blockTools.collapseSelection(sel);
    const block = topOf(root, range.startContainer);
    if (block && block.tagName === "HR") placeCaretRoot(blockTools.ensureParagraphAfter(block), 0);
    const r = (view.getSelection() as Selection).getRangeAt(0);
    const firstNode = frag.firstChild;
    const lastNode = frag.lastChild;
    r.insertNode(frag);
    if (!lastNode) return;
    if (isAtom(firstNode)) {
      const prev = firstNode.previousSibling;
      if (!prev || isAtom(prev)) (firstNode.parentNode as Node).insertBefore(root.ownerDocument.createTextNode("\u200b"), firstNode);
    }
    if (isAtom(lastNode)) {
      const next = lastNode.nextSibling;
      const slot = next?.nodeType === 3 ? next as Text : (lastNode.parentNode as Node).insertBefore(root.ownerDocument.createTextNode("\u200b"), next) as Text;
      if (!slot.data.startsWith("\u200b")) slot.insertData(0, "\u200b");
      placeCaretRoot(slot, 1);
      return;
    }
    placeCaretRoot((lastNode.parentNode as Node), [...(lastNode.parentNode as Node).childNodes].indexOf(lastNode) + 1);
  }

  async function insertBlocks(blocksToInsert: readonly InputBlock[], { skipConfirm = false }: { skipConfirm?: boolean } = {}): Promise<boolean> {
    if (!blocksToInsert.length) return false;
    const textual = (b: InputBlock): b is InputTextBlock => !["table", "divider", "codeblock"].includes(b.type);
    if (blocksToInsert.length === 1 && textual(blocksToInsert[0])) {
      const frag = root.ownerDocument.createDocumentFragment();
      appendRuns(frag, blocksToInsert[0].children, token);
      insertFragment(frag);
      return true;
    }
    if (!skipConfirm) {
      const before = root.children.length;
      const warnings = thresholdWarnings({ blocks: before }, { blocks: before + blocksToInsert.length });
      if (warnings.length && !(await confirmThresholds(warnings))) return false;
    }
    const sel = selection();
    if (sel && !sel.isCollapsed) blockTools.collapseSelection(sel);
    const rootCaret = sel?.anchorNode === root ? sel.anchorOffset : -1;
    const block = rootCaret < 0 ? (caretBlock(root, view) as HTMLElement | null) ?? root.lastElementChild as HTMLElement : null;
    let after: Element | null = block;
    if (rootCaret >= 0) {
      // Whole blocks were selected and removed: insert where they were.
      after = (root.childNodes[rootCaret - 1] as Element | null | undefined) ?? null;
      if (after && after.nodeType !== 1) after = after.previousElementSibling;
    }
    if (block && block.tagName !== "TABLE" && block.tagName !== "HR" && selection()) {
      const range = (view.getSelection() as Selection).getRangeAt(0);
      const tail = root.ownerDocument.createRange();
      tail.setStart(range.startContainer, range.startOffset);
      tail.setEnd(block, block.childNodes.length);
      const rest = tail.extractContents();
      const tailEl = blockElement(root.ownerDocument, blockTypeOf(block) === "heading" ? "paragraph" : blockTypeOf(block), blockTools.optionsOf(block));
      tailEl.append(rest);
      if (!isEmptyBlock(tailEl)) block.after(tailEl);
      if (isEmptyBlock(block)) {
        after = block.previousElementSibling;
        block.remove();
      }
    }
    let last: HTMLElement | null = null;
    for (const b of blocksToInsert) {
      const el = renderBlock(root.ownerDocument, { ...b, id: b.id } as Block, token);
      delete el.dataset.id;
      if (!(await blockTools.insertBlockAfter(after, el, { skipConfirm: true }))) break;
      if (!after) root.prepend(el);
      after = el;
      last = el;
    }
    if (last) {
      placeCaretRoot(last, last.childNodes.length && (last.lastChild as ChildNode).nodeName === "BR" ? last.childNodes.length - 1 : last.childNodes.length);
    }
    return last !== null;
  }

  async function pasteClipboardImage(): Promise<boolean> {
    if (typeof readClipboardImage !== "function") return false;
    let image: ClipboardImage | null;
    try { image = await readClipboardImage(); } catch { return false; }
    if (!image?.bytes && !image?.blob) return false;
    const name = image.name || "clipboard.png";
    const sizeBytes = image.bytes?.byteLength ?? (image.blob as Blob).size;
    const warnings = images.stagedFileWarnings([{ name, bytes: sizeBytes }]);
    const generation = contentGeneration();
    if (!(await confirmThresholds(warnings))) return true;
    try {
      const blob = image.blob ?? new Blob([image.bytes as BlobPart], { type: image.type || "image/png" });
      await images.insertImages([await images.stageBlob(blob, name)], { skipConfirm: true, expectedGeneration: generation });
    } catch (err) {
      onNotice(String(err));
    }
    return true;
  }

  let pasteSeen = false;

  function onPasteKey(): void {
    pasteSeen = false;
    setTimeout(() => { if (!pasteSeen) pasteClipboardImage(); }, 150);
  }

  function inertBody(html: string): HTMLElement {
    // Untrusted HTML is parsed in an inert document; it is never assigned to a live-document
    // element, so event handlers and resource loads in pasted or dropped markup cannot run.
    const view = root.ownerDocument.defaultView ?? globalThis;
    const Parser = view.DOMParser ?? globalThis.DOMParser;
    if (typeof Parser === "function") return new Parser().parseFromString(html, "text/html").body;
    const inert = root.ownerDocument.implementation.createHTMLDocument("");
    inert.body.innerHTML = html;
    return inert.body;
  }

  function inertHtmlBlocks(html: string): Block[] {
    return blocksFromDom(inertBody(html), { token, foreign: true });
  }

  /** Blocks copied from a carpinote editor, or null for any other HTML. */
  function copiedBlocks(html: string): { blocks: Block[]; lostChips: boolean } | null {
    const clip = html ? inertBody(html).querySelector(`[${CLIP_ATTRIBUTE}]`) : null;
    if (!clip) return null;
    const own = clip.getAttribute(CLIP_ATTRIBUTE) === token;
    const lostChips = !own && clip.querySelector(".nchip") !== null;
    const blocks = blocksFromDom(clip, { token });
    // Without its chips, a paragraph that only held images is empty.
    const kept = (block: Block) => block.type === "divider" || (block as TableBlock).rows || (block as TextBlock).children?.length;
    return { blocks: lostChips ? blocks.filter(kept) : blocks, lostChips };
  }

  /** Attachment warnings for pasted chips; an asset the note already has adds no bytes. */
  function chipWarnings(blocks: readonly InputBlock[]): ThresholdWarning[] {
    const chips = runsIn(blocks).filter(isChip);
    if (!chips.length) return [];
    const known = new Set([...root.querySelectorAll<HTMLElement>(".nchip")].map((el) => el.dataset.staged));
    const files: ThresholdFile[] = [];
    for (const { image } of chips) {
      if (known.has(image.stagedName)) continue;
      known.add(image.stagedName);
      files.push({ name: image.assetName, bytes: image.sizeBytes });
    }
    return images.stagedFileWarnings(files, chips.length);
  }

  /** Chip ids identify attachments, so a duplicate needs its own; a cut chip keeps the original. */
  function giveUniqueChipIds(blocks: readonly InputBlock[]): void {
    const used = new Set([...root.querySelectorAll<HTMLElement>(".nchip")].map((el) => el.dataset.nodeId));
    for (const run of runsIn(blocks)) {
      if (!isChip(run)) continue;
      if (used.has(run.id)) run.id = makeNodeId();
      used.add(run.id);
    }
  }

  /** Watches the caret across an await; the returned check tells whether it can still be used. */
  function keepCaret() {
    const saved = saveRange();
    const generation = contentGeneration();
    // A live range survives a re-render by collapsing to the root, so the range alone cannot
    // tell that the document was replaced.
    const stale = () => isReadOnly() || contentGeneration() !== generation
      || !saved || !root.contains(saved.startContainer) || !root.contains(saved.endContainer);
    return { stale, restore: () => restoreRange(saved) };
  }

  /** Pastes code as a diagram; false when it is not one and must be pasted as text. */
  async function pasteDiagram(code: string): Promise<boolean> {
    const caret = keepCaret();
    const image = await diagramFrom(code, (files) => confirmThresholds(images.stagedFileWarnings(files, 1)));
    if (caret.stale()) return true;
    caret.restore();
    if (image === undefined) return false;
    if (image === null) return true;
    // The text goes in first, so undoing the diagram leaves its code in the note.
    record("paste");
    const text: InputBlock = { id: makeBlockId(), type: "codeblock", children: [{ type: "text", text: code }] };
    if (!(await insertBlocks([text], { skipConfirm: true }))) return true;
    decorate();
    const inserted = topOf(root, (view.getSelection() as Selection).anchorNode) as Element;
    record("image");
    const paragraph = renderBlock(root.ownerDocument, { id: makeBlockId(), type: "paragraph", children: [{ type: "chip", id: makeNodeId(), image }] } as Block, token);
    delete paragraph.dataset.id;
    inserted.replaceWith(paragraph);
    placeCaretRoot(paragraph, paragraph.childNodes.length);
    decorate();
    images.loadImages();
    changed("Imagen");
    return true;
  }

  /** A pasted address with nothing else becomes a link, named as the copied one if it had a text. */
  function pastedLink(plain: string, html: string): RunInput | null {
    const address = plain.trim();
    const link = /\s/.test(address) || address.length >= PASTE_COLLAPSE_CHARS ? null : addressTarget(address);
    if (!link) return null;
    const runs = html ? runsIn(inertHtmlBlocks(html)) : [];
    const copied = runs.length === 1 && !isChip(runs[0]) && runs[0].link ? runs[0].text.trim() : "";
    return pastedLinkRun(link, { asChip: isLinkChipOnPaste(), name: copied === link ? "" : copied, address });
  }

  function withLinkedAddresses(blocks: readonly InputBlock[]): InputBlock[] {
    const asChip = isLinkChipOnPaste();
    return blocks.map((block): InputBlock => {
      if (block.type === "codeblock") return block;
      const { rows } = block as TableBlock;
      if (rows) return { ...block, rows: rows.map((row) => row.map((cell) => linkAddresses(cell, asChip))) } as InputBlock;
      const { children } = block as InputTextBlock;
      return children ? { ...block, children: linkAddresses(children, asChip) } as InputBlock : block;
    });
  }

  async function onPaste(e: ClipboardEvent): Promise<void> {
    if (isReadOnly()) return;
    pasteSeen = true;
    e.preventDefault();
    const data = e.clipboardData;
    const isMedia = (type: string | null | undefined): boolean => /^(image|video|audio)\//.test(type ?? "");
    const isExcalidrawFile = (file: { name?: string; path?: string } | null | undefined): boolean => /\.excalidraw$/i.test(String(file?.name || file?.path || ""));
    const acceptedFile = (file: File | null | undefined, type: string | null | undefined = file?.type): file is File => Boolean(file) && (isMedia(type) || isExcalidrawFile(file));
    const fromItems = [...(data?.items ?? [])]
      .filter((i) => i.kind === "file")
      .map((i) => ({ file: i.getAsFile(), type: i.type }))
      .filter(({ file, type }) => acceptedFile(file, type))
      .map(({ file }) => file as File);
    const files: File[] = fromItems.length ? fromItems : [...(data?.files ?? [])].filter((f) => acceptedFile(f));
    if (files.length) {
      if (files.some(isExcalidrawFile)) {
        await images.stageFiles(files as ClipboardFile[]);
        return;
      }
      const warnings = images.stagedFileWarnings(files.map((f) => ({ name: f.name || "clipboard.png", bytes: f.size })));
      const generation = contentGeneration();
      if (!(await confirmThresholds(warnings))) return;
      const staged: Awaited<ReturnType<EditorServices["images"]["stageBlob"]>>[] = [];
      for (const f of files) {
        try { staged.push(await images.stageBlob(f, f.name)); } catch (err) { onNotice(String(err)); }
      }
      await images.insertImages(staged, { skipConfirm: true, expectedGeneration: generation });
      return;
    }
    const html = data?.getData("text/html") ?? "";
    const plain = data?.getData("text/plain") ?? "";
    if (!html && !plain) {
      if (!(await pasteClipboardImage())) onNotice(t("El portapapeles no tiene texto ni una imagen que se pueda pegar"));
      return;
    }
    const copied = inCode() ? null : copiedBlocks(html);
    if (copied?.lostChips) onNotice(t("Las imágenes de otra nota no se pueden pegar"));
    if (copied && !copied.blocks.length) return;
    const diagram = copied || inCode() ? null : mermaidCandidate(plain);
    if (diagram && (await pasteDiagram(diagram))) return;
    const canLink = !copied && !inCode() && !elementOf(startNode())?.closest("a");
    const link = canLink ? pastedLink(plain, html) : null;
    const beforeChars = totalTextChars();
    const addedChars = copied
      ? runsIn(copied.blocks).reduce((total, run) => total + (isChip(run) ? 0 : run.text.length), 0)
      : plain.length;
    const charWarnings = thresholdWarnings({ chars: beforeChars }, { chars: beforeChars + addedChars });
    const lines = plain.split("\n").length;
    let pendingBlocks: InputBlock[] | null = null;
    let collapsedPaste = false;
    if (copied) {
      pendingBlocks = copied.blocks;
    } else if (link) {
      pendingBlocks = [{ id: makeBlockId(), type: "paragraph", children: [link] }];
    } else if (!inCode() && (lines >= PASTE_COLLAPSE_LINES || plain.length >= PASTE_COLLAPSE_CHARS)) {
      collapsedPaste = true;
      pendingBlocks = [{
        id: makeBlockId(),
        type: "codeblock",
        extra: { paste: true },
        children: [{ type: "text", text: plain.replace(/\n+$/, "") }],
      }];
    } else if (inCode()) {
      // plain text goes straight into the current code block
    } else if (html && !html.includes("<pre")) {
      pendingBlocks = inertHtmlBlocks(html);
    } else if (plain.includes("\n")) {
      pendingBlocks = parseMarkdownToBlocks(plain, null);
    } else if (canLink) {
      const runs = linkAddresses([{ type: "text", text: plain }], isLinkChipOnPaste());
      if (runs.length > 1) pendingBlocks = [{ id: makeBlockId(), type: "paragraph", children: runs }];
    }
    if (pendingBlocks && !pendingBlocks.length) pendingBlocks = null;
    if (pendingBlocks && canLink) pendingBlocks = withLinkedAddresses(pendingBlocks);
    const textual = (b: InputBlock): b is InputTextBlock => !["table", "divider", "codeblock"].includes(b.type);
    const blockWarnings = pendingBlocks && !(pendingBlocks.length === 1 && textual(pendingBlocks[0]))
      ? thresholdWarnings({ blocks: root.children.length }, { blocks: root.children.length + pendingBlocks.length })
      : [];
    const warnings = [...charWarnings, ...blockWarnings, ...chipWarnings(pendingBlocks ?? [])];
    const needsConfirm = warnings.length > 0;
    const confirmed = needsConfirm ? await confirmThresholds(warnings) : true;
    const steps = planPaste({ needsConfirm, confirmed });
    if (!steps.includes("record")) return;
    record("paste");
    if (pendingBlocks) {
      giveUniqueChipIds(pendingBlocks);
      if (!(await insertBlocks(pendingBlocks, { skipConfirm: true }))) return;
      if (collapsedPaste) {
        decorate();
        const folded = topOf(root, (view.getSelection() as Selection).anchorNode);
        if (folded && isPaste(folded)) placeCaretRoot(blockTools.ensureParagraphAfter(folded), 0);
      }
    } else {
      const pre = elementOf(startNode())?.closest("pre");
      if (!pre || !blockTools.insertCodeText(pre, plain)) execCommand("insertText", false, plain);
    }
    decorate();
    images.loadImages();
    changed("Pegar");
  }

  const codeOf = (node: Node | null | undefined): Element | null => (node?.nodeType === 1 ? node as Element : node?.parentElement)?.closest("pre, code") ?? null;

  /** Whether there is a selection to copy as blocks; inside one code element the browser copies. */
  function copiesBlocks(e: ClipboardEvent): boolean {
    const sel = selection();
    if (!sel || sel.isCollapsed || !e.clipboardData) return false;
    const code = codeOf(sel.anchorNode);
    return !code || code !== codeOf(sel.focusNode);
  }

  function onCopy(e: ClipboardEvent): void {
    if (copiesBlocks(e)) copySelection(e);
  }

  function onCut(e: ClipboardEvent): void {
    if (!copiesBlocks(e)) return;
    e.preventDefault();
    if (!copySelection(e) || isReadOnly()) return;
    record("cut");
    blockTools.cutSelection();
    afterDelete();
    changed("Cortar selección");
  }

  function copySelection(e: ClipboardEvent): boolean {
    const sel = selection() as Selection;
    const holder = root.ownerDocument.createElement("div");
    holder.append(sel.getRangeAt(0).cloneContents());
    clearResizeFocus(holder);
    clearSelectionMarks(holder);
    for (const cell of holder.querySelectorAll("th, td")) cell.removeAttribute("title");
    const doc = { title: t("Nota"), blocks: blocksFromDom(holder, { token }) };
    let markdown = serializeToMarkdown(doc).trimEnd();
    if (typeof exportSelection === "function") {
      try {
        const assets = collectPayloadAssets(doc).map((asset) => ({
          name: asset.exportName,
          ...asset,
        }));
        const exported = exportSelection(markdown, assets);
        if (typeof exported === "string") markdown = exported;
      } catch (err) {
        onNotice(String(err));
      }
    }
    if (!markdown) return false;
    e.preventDefault();
    (e.clipboardData as DataTransfer).setData("text/plain", markdown);
    holder.setAttribute(CLIP_ATTRIBUTE, token);
    keepLeadingNewlines(holder);
    (e.clipboardData as DataTransfer).setData("text/html", holder.outerHTML);
    return true;
  }

  /** Inserts literal lines at the caret, separated by `<br>`, without leaving the current element. */
  function insertInlineLines(text: string): void {
    const sel = selection() as Selection;
    const range = sel.isCollapsed ? sel.getRangeAt(0) : blockTools.collapseSelection(sel);
    const doc = root.ownerDocument;
    const frag = doc.createDocumentFragment();
    text.replace(/\n+$/, "").split("\n").forEach((line, index) => {
      if (index) frag.append(doc.createElement("br"));
      if (line) frag.append(doc.createTextNode(line));
    });
    const last = frag.lastChild as ChildNode;
    range.insertNode(frag);
    placeCaretRoot((last.parentNode as Node), [...(last.parentNode as Node).childNodes].indexOf(last) + 1);
  }

  async function pastePlain(): Promise<void> {
    if (isReadOnly()) return;
    const caret = keepCaret();
    let raw: string;
    try {
      raw = await readText();
    } catch {
      if (!caret.stale()) onNotice(t("No se pudo leer el portapapeles"));
      return;
    }
    if (caret.stale()) return;
    caret.restore();
    const text = normalizePlainNewlines(raw);
    const lines = splitPlainLines(text);
    const element = elementOf(startNode());
    const pre = element?.closest("pre");
    const inline = !pre && Boolean(element?.closest("code, td"));
    if (!text || (!pre && !lines.length)) {
      onNotice(t("El portapapeles no tiene texto que se pueda pegar"));
      return;
    }
    const addsBlocks = !pre && !inline && lines.length > 1;
    const chars = totalTextChars();
    const count = root.children.length;
    const warnings = [
      ...thresholdWarnings({ chars }, { chars: chars + text.length }),
      ...(addsBlocks ? thresholdWarnings({ blocks: count }, { blocks: count + lines.length }) : []),
    ];
    if (warnings.length && !(await confirmThresholds(warnings))) return;
    if (caret.stale()) return;
    caret.restore();
    record("paste");
    if (pre) {
      if (!blockTools.insertCodeText(pre, text)) execCommand("insertText", false, text);
    } else if (inline && lines.length > 1) {
      insertInlineLines(text);
    } else if (addsBlocks) {
      await insertBlocks(lines.map((line): InputBlock => ({
        id: makeBlockId(),
        type: "paragraph",
        children: [{ type: "text", text: line }],
      })), { skipConfirm: true });
    } else {
      execCommand("insertText", false, lines[0]);
    }
    changed("Pegar");
  }

  const elementOf = (node: Node | null | undefined): Element | null | undefined => (node?.nodeType === 1 ? node as Element : node?.parentElement);
  // Pasting lands at the range start, which differs from the anchor in a backward selection.
  const startNode = (): Node | null => {
    const sel = selection();
    return sel?.rangeCount ? sel.getRangeAt(0).startContainer : null;
  };
  const inCode = (): boolean => Boolean(elementOf(startNode())?.closest("pre, code"));

  function onDrop(e: DragEvent): void {
    if (isReadOnly()) return;
    const files: File[] = [...(e.dataTransfer?.files ?? ((e as DropEventShape).detail as DropDetail | null | undefined)?.files ?? (e as DropEventShape).files ?? [])];
    if (!files.length) {
      const transfer = e.dataTransfer ?? ((e as DropEventShape).detail as DropDetail | null | undefined)?.dataTransfer ?? null;
      const html = transfer?.getData?.("text/html") ?? "";
      const plain = transfer?.getData?.("text/plain") ?? "";
      if (!html && !plain) return;
      e.preventDefault();
      const range = root.ownerDocument.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (range && root.contains(range.startContainer)) placeCaretRoot(range.startContainer, range.startOffset);
      void (async () => {
        const blocks = html ? inertHtmlBlocks(html) : parseMarkdownToBlocks(plain, null);
        if (!blocks.length) return;
        const beforeChars = totalTextChars();
        const warnings = [
          ...thresholdWarnings({ chars: beforeChars }, { chars: beforeChars + plain.length }),
          ...(blocks.length > 1
            ? thresholdWarnings({ blocks: root.children.length }, { blocks: root.children.length + blocks.length })
            : []),
          ...chipWarnings(blocks),
        ];
        if (warnings.length && !(await confirmThresholds(warnings))) return;
        record("drop");
        giveUniqueChipIds(blocks);
        await insertBlocks(blocks, { skipConfirm: true });
        images.loadImages();
        changed("Soltar");
      })();
      return;
    }
    e.preventDefault();
    const range = root.ownerDocument.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (range && root.contains(range.startContainer)) placeCaretRoot(range.startContainer, range.startOffset);
    images.stageFiles(files as ClipboardFile[]);
  }


  return {
    insertFragment,
    insertBlocks,
    keepCaret,
    onPasteKey,
    onPaste,
    onCopy,
    onCut,
    pastePlain,
    onDrop,
  };
}

export type ClipboardTools = ReturnType<typeof createClipboardTools>;
