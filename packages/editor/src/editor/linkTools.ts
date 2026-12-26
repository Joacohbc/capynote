// Links of the note: the bar that edits them and the chips that show some of them. It keeps the
// selected chip and the open bar; the controller reads both to draw its state.
import { normalizeLinkTarget } from "@/document/links.ts";
import { adjacentChip, appendRuns, fillLinkChip, isLinkChip, linkChipOf, removeChipNode, unwrap } from "@/editor/dom.ts";
import { pointBesideChip, topOf } from "@/editor/selection.ts";
import { linkTitle } from "@/editor/sites.ts";
import type { Chip, LinkChip, RunInput } from "@/document/model.ts";
import type { EditorServices } from "@/editor/types.ts";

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

interface LinkToolsOptions extends Pick<EditorServices, "root" | "token" | "view" | "isReadOnly" | "t" | "selection" | "record" | "changed" | "onNotice" | "placeCaretRoot" | "execCommand" | "inCode"> {
  emitState: () => void;
  clearChipBar: () => void;
  /** Forgets the last undo step, when its change was taken back by other means. */
  forgetLastStep: () => void;
  insertRun: (run: RunInput) => void;
}

export function createLinkTools({
  root,
  token,
  view,
  isReadOnly,
  t,
  selection,
  record,
  changed,
  onNotice,
  placeCaretRoot,
  execCommand,
  inCode,
  emitState,
  clearChipBar,
  forgetLastStep,
  insertRun,
}: LinkToolsOptions) {
  let savedRange: Range | null = null;
  let linkBar: EditorLinkBar | null = null;
  /** Link chip whose bar is open. */
  let linkChip: HTMLAnchorElement | null = null;
  let crossedChip: HTMLElement | null = null;
  /** The selected link chip as it was, once the open bar has changed it. */
  let linkChipBefore: { title: string; chip: LinkChip } | null = null;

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
    if (isReadOnly() || !linkChip?.isConnected) return;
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
      forgetLastStep();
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

  function selectLinkChip(el: HTMLAnchorElement): void {
    clearChipBar();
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
    if (!linkChip || isReadOnly()) return;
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
    if (isReadOnly()) return;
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
      else insertRun(run);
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
    if (isReadOnly()) return;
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

  function dropLostLinkChip(): void {
    if (!linkChip || linkChip.isConnected) return;
    closeLinkBar();
    emitState();
  }

  return {
    get bar(): EditorLinkBar | null { return linkBar; },
    get selectedChip(): HTMLAnchorElement | null { return linkChip; },
    /** Remembers the chip that the arrows have just crossed. */
    setCrossedChip: (chip: HTMLElement | null): void => { crossedChip = chip; },
    openLinkBar,
    updateLinkBar,
    setLinkUrl,
    cancelLinkBar,
    closeLinkBar,
    selectLinkChip,
    removeLinkChip,
    unwrapLinkChips,
    applyLink,
    removeLink,
    dropLostLinkChip,
  };
}
