// Labels of the chips and of the big pastes, which fold.
import { codeText } from "@/editor/dom.ts";
import type { Fields } from "@/document/model.ts";
import type { EditorServices } from "@/editor/types.ts";

/** Big pastes are code blocks tagged `paste`; they fold. */
export function isPaste(el: Element | null | undefined): el is HTMLElement {
  if (el?.tagName !== "PRE" || !(el as HTMLElement).dataset.extra) return false;
  try { return (JSON.parse((el as HTMLElement).dataset.extra as string) as Fields).paste === true; } catch { return false; }
}

export function createPasteTools({ root, t }: Pick<EditorServices, "root" | "t">) {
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

  return { decorate, togglePaste };
}
