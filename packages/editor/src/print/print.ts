// Printable copy of the note. The system print dialog turns it into a PDF, so there is no PDF
// library to load. Images are always <img> elements with a blob URL, also the SVG ones.
import { clearSelectionMarks } from "@/editor/tableDom.ts";

export interface PrintableOptions {
  title: string;
  urlFor(stagedName: string): Promise<string>;
}

/** Copy of the editor content without its controls, with the images and the folded texts in full. */
export async function printableNote(content: HTMLElement, { title, urlFor }: PrintableOptions): Promise<HTMLElement> {
  const document = content.ownerDocument;
  const copy = content.cloneNode(true) as HTMLElement;
  for (const name of ["contenteditable", "role", "tabindex", "aria-multiline", "data-note-token"]) copy.removeAttribute(name);
  copy.classList.remove("big", "hidden");
  for (const handle of copy.querySelectorAll(".col-resize, .table-measure-clone")) handle.remove();
  for (const table of copy.querySelectorAll(".cells-truncate")) table.classList.replace("cells-truncate", "cells-wrap");
  for (const text of copy.querySelectorAll<HTMLElement>("pre[data-paste-label]")) text.dataset.open = "true";
  clearSelectionMarks(copy);
  for (const link of copy.querySelectorAll(".linkchip.selected")) link.classList.remove("selected");
  await Promise.all([...copy.querySelectorAll<HTMLElement>(".nchip")].map(async (chip) => {
    chip.classList.remove("selected", "flash");
    chip.dataset.caption ||= chip.dataset.asset ?? "";
    if (chip.dataset.media) return;
    // An image that cannot be read stays as a label with its name.
    const url = await urlFor(chip.dataset.staged ?? "").catch(() => null);
    if (!url) return;
    const image = document.createElement("img");
    image.className = "print-image";
    image.alt = chip.dataset.caption;
    image.src = url;
    await image.decode?.().catch(() => {});
    chip.replaceWith(image);
  }));

  const page = document.createElement("div");
  page.className = "cn-print cn-light";
  const heading = title.trim();
  if (heading && copy.firstElementChild?.textContent?.trim() !== heading) {
    const element = document.createElement("h1");
    element.className = "print-title";
    element.textContent = heading;
    page.append(element);
  }
  page.append(copy);
  return page;
}

/**
 * Shows only `page` to the printer while `print` runs. It is removed on `afterprint`, because some
 * engines return from `print` before they read the page. The document title is the name that the
 * dialog suggests for the PDF.
 */
export async function printPage(page: HTMLElement, name: string, print: () => unknown): Promise<void> {
  const document = page.ownerDocument;
  const view = document.defaultView as Window;
  const previousTitle = document.title;
  const clean = (): void => {
    view.removeEventListener("afterprint", clean);
    page.remove();
    document.documentElement.classList.remove("cn-printing");
    document.title = previousTitle;
  };
  document.body.append(page);
  document.documentElement.classList.add("cn-printing");
  document.title = name;
  view.addEventListener("afterprint", clean);
  try {
    await document.fonts?.ready;
    await print();
  } catch (error) {
    clean();
    throw error;
  }
}
