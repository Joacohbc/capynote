// Chip image of a Mermaid diagram: the rendered SVG plus its code as an associated Markdown file.
import { diagramChipImage } from "@/editor/diagramImage.ts";
import { diagramTheme, renderDiagram } from "@/mermaid/render.ts";
import { diagramField, fencedMermaid } from "@/mermaid/source.ts";

const SOURCE_NAME = "diagrama.md";

/**
 * Image for the code, keeping what an existing chip already had, or null when the user declines a
 * size warning. Throws when the code is not a diagram.
 */
export async function diagramImage(code, { element, item = null, stageFile, confirmFiles }) {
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
