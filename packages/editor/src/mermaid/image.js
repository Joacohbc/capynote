// Chip image of a Mermaid diagram: the rendered SVG plus its code as an associated Markdown file.
import { diagramTheme, renderDiagram } from "@/mermaid/render.js";
import { SOURCE_ROLE, diagramField, fencedMermaid } from "@/mermaid/source.js";

const IMAGE_NAME = "diagrama.svg";
const SOURCE_NAME = "diagrama.md";

/**
 * Image for the code, keeping what an existing chip already had, or null when the user declines a
 * size warning. Throws when the code is not a diagram.
 */
export async function diagramImage(code, { element, item = null, stageFile, confirmFiles }) {
  const { svg, width, height } = await renderDiagram(code, diagramTheme(element));
  const added = [
    { name: IMAGE_NAME, blob: new Blob([svg], { type: "image/svg+xml" }) },
    { name: SOURCE_NAME, blob: new Blob([`${fencedMermaid(code)}\n`], { type: "text/markdown" }) },
  ];
  if (!(await confirmFiles(added.map(({ name, blob }) => ({ name, bytes: blob.size }))))) return null;
  const [image, source] = await Promise.all(added.map(({ name, blob }) => stageFile({ name, blob })));
  const files = (item?.files ?? []).filter(({ role }) => role !== SOURCE_ROLE);
  const previous = item?.files.find(({ role }) => role === SOURCE_ROLE);
  return {
    stagedName: image.stagedName,
    assetName: IMAGE_NAME,
    sizeBytes: image.sizeBytes,
    width,
    height,
    files: [...files, { ...previous, archivePath: `assets/${SOURCE_NAME}`, assetName: SOURCE_NAME, stagedName: source.stagedName, stagedSize: source.sizeBytes, role: SOURCE_ROLE }],
    extra: { ...item?.extra, diagram: diagramField(item?.extra.diagram, code) },
  };
}
