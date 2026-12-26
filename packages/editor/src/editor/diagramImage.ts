// Shared chip image for diagrams: rendered SVG plus its source as an associated file.
import { sanitizeAssetName } from "@/document/fileNames.ts";
import type { ConfirmFiles, StageFile } from "@/annotate/session.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { ChipImage, Fields } from "@/document/model.ts";
import { SOURCE_ROLE } from "@/mermaid/source.ts";

const DEFAULT_IMAGE_NAME = "diagrama.svg";

interface DiagramChipOptions {
  svg: string;
  width: number;
  height: number;
  sourceName: string;
  sourceBlob: Blob;
  field: (previous: Fields | null | undefined) => Fields;
  baseName?: string | null;
  item?: Partial<Pick<ChipInfo, "files" | "extra">> | null;
  stageFile: StageFile;
  confirmFiles: ConfirmFiles;
}

/** Names after the imported file, or the default ones for a diagram drawn in the note. */
function diagramNames(baseName: string | null, sourceName: string): { imageName: string; sourceName: string } {
  const stem = (String(baseName ?? "").split(/[\\/]/).pop() as string).replace(/\.[^.]*$/, "");
  if (!stem) return { imageName: DEFAULT_IMAGE_NAME, sourceName };
  const ext = sourceName.split(".").pop();
  return { imageName: sanitizeAssetName(`${stem}.svg`, "svg"), sourceName: sanitizeAssetName(`${stem}.${ext}`, ext) };
}

/**
 * Stages the SVG and source file and builds the chip image, keeping what an existing chip already
 * had, or null when the user declines a size warning.
 */
export async function diagramChipImage({ svg, width, height, sourceName, sourceBlob, field, baseName = null, item = null, stageFile, confirmFiles }: DiagramChipOptions): Promise<Partial<ChipImage> | null> {
  const names = diagramNames(baseName, sourceName);
  const added = [
    { name: names.imageName, blob: new Blob([svg], { type: "image/svg+xml" }) },
    { name: names.sourceName, blob: sourceBlob },
  ];
  if (!(await confirmFiles(added.map(({ name, blob }) => ({ name, bytes: blob.size }))))) return null;
  const [image, source] = await Promise.all(added.map(({ name, blob }) => stageFile({ name, blob })));
  const files = (item?.files ?? []).filter(({ role }) => role !== SOURCE_ROLE);
  const previous = item?.files?.find(({ role }) => role === SOURCE_ROLE);
  return {
    stagedName: image.stagedName,
    assetName: names.imageName,
    sizeBytes: image.sizeBytes,
    width,
    height,
    files: [...files, { ...previous, archivePath: `assets/${names.sourceName}`, assetName: names.sourceName, stagedName: source.stagedName, stagedSize: source.sizeBytes, role: SOURCE_ROLE }],
    extra: { ...item?.extra, diagram: field(item?.extra?.diagram as Fields | null | undefined) },
  };
}
