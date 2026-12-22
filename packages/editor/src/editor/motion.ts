// Typing animations: a caret that slides and short transitions of the block that changes. It only
// watches the editor: nothing here is written to the note, its HTML or the undo history. Whenever
// the caret cannot be measured with certainty, the native one is shown.

export const CARET_MS = 80;
export const BLOCK_MS = 120;
/** A bigger change is a paste, an undo or another note, and it appears at once. */
const MAX_ANIMATED_BLOCKS = 2;
const INDENT_PX = 22;
const BLINK_MS = 1060;

interface CaretBox {
  left: number;
  top: number;
  height: number;
}

interface MotionOptions {
  root: HTMLElement;
  /** Positioned scroll container of the editor, where the caret is drawn. */
  layer: HTMLElement;
  isEnabled?: () => boolean;
}

/** The box of a collapsed selection, or null when the engine gives none or more than one. */
export function caretBox(selection: Pick<Selection, "rangeCount" | "isCollapsed" | "getRangeAt"> | null | undefined): CaretBox | null {
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  let rects: DOMRectList | undefined = range.getClientRects?.();
  if (rects && !rects.length) rects = lineBreakAt(range)?.getClientRects();
  if (rects?.length !== 1 || !rects[0].height) return null;
  if (isAtLineWrap(range, rects[0])) return null;
  const { left, top, height } = rects[0];
  return { left, top, height };
}

/** An empty block or line has no text to measure, only its <br>. */
function lineBreakAt({ startContainer: node, startOffset }: Range): Element | null {
  const child = node.childNodes[startOffset];
  if (child?.nodeName === "BR") return child as Element;
  const element = node.nodeType === 1 ? node as Element : node.parentElement;
  const breaks = element?.querySelectorAll("br");
  return breaks?.length === 1 && !(element?.textContent ?? "").replace(/\u200b/g, "") ? breaks[0] : null;
}

/**
 * Between the end of a wrapped line and the start of the next there is a single offset, and only
 * the engine knows on which of the two the caret is.
 */
function isAtLineWrap(range: Range, box: DOMRect): boolean {
  const { startContainer: node, startOffset: offset } = range;
  if (node.nodeType !== 3) return false;
  const text = (node as Text).data;
  const middle = box.top + box.height / 2;
  const isOnOtherLine = (source: Node, start: number): boolean => {
    const character = node.ownerDocument?.createRange() as Range;
    character.setStart(source, start);
    character.setEnd(source, start + 1);
    const rects = character.getClientRects();
    const rect = rects[rects.length - 1];
    return Boolean(rect) && Math.abs(rect.top + rect.height / 2 - middle) > box.height / 2;
  };
  // Only a long word that was cut continues below without a space.
  if (/\S/.test(text[offset] ?? "") && isOnOtherLine(node, offset)) return true;
  // Engines place the space of the wrap on either line, so the letter before it decides.
  const before = lastLetter(text.slice(0, offset));
  if (before >= 0) return isOnOtherLine(node, before);
  const leaf = previousLeaf(node);
  const letter = leaf?.nodeType === 3 ? lastLetter((leaf as Text).data) : -1;
  return letter >= 0 && isOnOtherLine(leaf as Node, letter);
}

const lastLetter = (text: string): number => text.replace(/[\s\u200b]+$/, "").length - 1;

const BLOCKS = "p, h1, h2, h3, h4, h5, h6, blockquote, pre, td, .nlist";

function previousLeaf(node: Node): Node | null {
  let current: Node | null = node;
  while (current && !current.previousSibling) {
    current = current.parentNode;
    if (!current || (current as Element).matches?.(BLOCKS)) return null;
  }
  current = current?.previousSibling ?? null;
  while (current?.lastChild) current = current.lastChild;
  return current;
}

export function createMotion({ root, layer, isEnabled = () => true }: MotionOptions) {
  const doc = root.ownerDocument;
  const view = doc.defaultView as Window & typeof globalThis;
  const caret = doc.createElement("div");
  caret.className = "smooth-caret";
  caret.hidden = true;
  caret.setAttribute("aria-hidden", "true");
  layer.append(caret);

  const reduced = view.matchMedia?.("(prefers-reduced-motion: reduce)");
  // On a touch screen the native caret has its own handle.
  const touch = view.matchMedia?.("(pointer: coarse)");
  let frame = 0;
  let composing = false;
  let last: CaretBox | null = null;
  let blink: Animation | null = null;
  const pending = new Map<HTMLElement, Keyframe[]>();

  const canAnimate = (): boolean => isEnabled() && !reduced?.matches && typeof caret.animate === "function";

  function showNative(): void {
    root.classList.remove("has-smooth-caret");
    caret.hidden = true;
    last = null;
    blink?.cancel();
    blink = null;
  }

  function currentBox(): CaretBox | null {
    if (composing || touch?.matches || !canAnimate() || doc.activeElement !== root || root.contentEditable !== "true") return null;
    const selection = view.getSelection();
    if (!selection?.anchorNode || !root.contains(selection.anchorNode)) return null;
    const box = caretBox(selection);
    if (!box) return null;
    const origin = layer.getBoundingClientRect();
    return {
      left: Math.round(box.left - origin.left + layer.scrollLeft),
      top: Math.round(box.top - origin.top + layer.scrollTop),
      height: Math.round(box.height),
    };
  }

  function moveCaret(): void {
    const box = currentBox();
    if (!box) {
      showNative();
      return;
    }
    if (last && last.left === box.left && last.top === box.top && last.height === box.height) return;
    // It appears in its place, and slides from there on.
    caret.style.transitionDuration = last ? `${CARET_MS}ms` : "0s";
    caret.style.transform = `translate(${box.left}px, ${box.top}px)`;
    caret.style.height = `${box.height}px`;
    caret.hidden = false;
    root.classList.add("has-smooth-caret");
    last = box;
    // Solid while it moves, like the native caret.
    blink?.cancel();
    blink = caret.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], { duration: BLINK_MS, iterations: Infinity });
  }

  function update(): void {
    frame = 0;
    // First the caret: a block that is moving would give a wrong place.
    moveCaret();
    for (const [block, frames] of pending) {
      if (!block.isConnected) continue;
      const animation = block.animate(frames, { duration: BLOCK_MS, easing: "ease-out" });
      animation.onfinish = schedule;
    }
    pending.clear();
  }

  function schedule(): void {
    if (!frame) frame = view.requestAnimationFrame(update);
  }

  function onMutations(mutations: MutationRecord[]): void {
    schedule();
    if (!canAnimate()) return;
    const added: HTMLElement[] = [];
    for (const mutation of mutations) {
      const target = mutation.target as HTMLElement;
      if (mutation.type === "attributes") {
        if (target.parentNode !== root) continue;
        const delta = (Number(target.dataset.indent) || 0) - (Number(mutation.oldValue) || 0);
        if (delta) pending.set(target, [{ transform: `translateX(${-delta * INDENT_PX}px)` }, { transform: "none" }]);
      } else if (target === root) {
        for (const node of mutation.addedNodes) if (node.nodeType === 1) added.push(node as HTMLElement);
      }
    }
    if (added.length > MAX_ANIMATED_BLOCKS) pending.clear();
    else for (const block of added) pending.set(block, [{ opacity: 0.3 }, { opacity: 1 }]);
  }

  const onCompositionStart = (): void => { composing = true; showNative(); };
  const onCompositionEnd = (): void => { composing = false; schedule(); };

  const mutations = new view.MutationObserver(onMutations);
  const sizes = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(schedule) : null;

  mutations.observe(root, { childList: true, characterData: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["data-indent"] });
  sizes?.observe(root);
  doc.addEventListener("selectionchange", schedule);
  root.addEventListener("focus", schedule);
  root.addEventListener("blur", showNative);
  root.addEventListener("compositionstart", onCompositionStart);
  root.addEventListener("compositionend", onCompositionEnd);

  function destroy(): void {
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0;
    pending.clear();
    mutations.disconnect();
    sizes?.disconnect();
    doc.removeEventListener("selectionchange", schedule);
    root.removeEventListener("focus", schedule);
    root.removeEventListener("blur", showNative);
    root.removeEventListener("compositionstart", onCompositionStart);
    root.removeEventListener("compositionend", onCompositionEnd);
    showNative();
    caret.remove();
  }

  return { refresh: schedule, destroy };
}

export type Motion = ReturnType<typeof createMotion>;
