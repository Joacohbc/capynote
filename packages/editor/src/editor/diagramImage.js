// Shared chip image for diagrams: rendered SVG plus its source as an associated file.
import { SOURCE_ROLE } from "@/mermaid/source.js";

const IMAGE_NAME = "diagrama.svg";

/**
 * Stages the SVG and source file and builds the chip image, keeping what an existing chip already
 * had, or null when the user declines a size warning.
 */
export async function diagramChipImage({ svg, width, height, sourceName, sourceBlob, field, item = null, stageFile, confirmFiles }) {
  const added = [
    { name: IMAGE_NAME, blob: new Blob([svg], { type: "image/svg+xml" }) },
    { name: sourceName, blob: sourceBlob },
  ];
  if (!(await confirmFiles(added.map(({ name, blob }) => ({ name, bytes: blob.size }))))) return null;
  const [image, source] = await Promise.all(added.map(({ name, blob }) => stageFile({ name, blob })));
  const files = (item?.files ?? []).filter(({ role }) => role !== SOURCE_ROLE);
  const previous = item?.files?.find(({ role }) => role === SOURCE_ROLE);
  return {
    stagedName: image.stagedName,
    assetName: IMAGE_NAME,
    sizeBytes: image.sizeBytes,
    width,
    height,
    files: [...files, { ...previous, archivePath: `assets/${sourceName}`, assetName: sourceName, stagedName: source.stagedName, stagedSize: source.sizeBytes, role: SOURCE_ROLE }],
    extra: { ...item?.extra, diagram: field(item?.extra?.diagram) },
  };
}
