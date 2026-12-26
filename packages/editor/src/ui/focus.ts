// Keeps keyboard focus inside a dialog or editor while its own key handler runs.
const FOCUSABLE = [
  "button:not(:disabled)",
  "input:not(:disabled)",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "a[href]",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(", ");

export function keepFocusInside(container: HTMLElement, event: KeyboardEvent): void {
  const focusables = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .filter((element) => element.getAttribute("tabindex") !== "-1" && !element.closest("[hidden]"));
  if (!focusables.length) return;
  const [edge, target] = event.shiftKey
    ? [focusables[0], focusables.at(-1)]
    : [focusables.at(-1), focusables[0]];
  const focused = container.ownerDocument.activeElement;
  if (focused !== edge && !(event.shiftKey && focused === container)) return;
  event.preventDefault();
  target?.focus();
}
