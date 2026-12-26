// Chip image of a Mermaid diagram: the rendered SVG plus its code as an associated Markdown file.
import type { ConfirmFiles, StageFile } from "@/annotate/session.ts";
import { diagramChipImage } from "@/editor/diagramImage.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { ChipImage } from "@/document/model.ts";
import { diagramTheme, renderDiagram } from "@/mermaid/render.ts";
import { diagramField, fencedMermaid } from "@/mermaid/source.ts";

const SOURCE_NAME = "diagrama.md";

interface DiagramImageOptions {
  element: Element;
  item?: Partial<Pick<ChipInfo, "files" | "extra">> | null;
  stageFile: StageFile;
  confirmFiles: ConfirmFiles;
}

/**
 * Image for the code, keeping what an existing chip already had, or null when the user declines a
 * size warning. Throws when the code is not a diagram.
 */
export async function diagramImage(code: string, { element, item = null, stageFile, confirmFiles }: DiagramImageOptions): Promise<Partial<ChipImage> | null> {
  const { svg, width, height } = await renderDiagram(code, diagramTheme(element));
  return diagramChipImage({
    svg,
    width,
    height,
    sourceName: SOURCE_NAME,
    sourceBlob: new Blob([`${fencedMermaid(code)}\n`], { type: "text/markdown" }),
    field: (previous) => diagramField(previous, code),
    item,
    stageFile,
    confirmFiles,
  });
}
