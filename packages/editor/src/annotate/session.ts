// Opens a chip image for annotation and turns the edited layers into the chip's next image.
import { editableEdits, editedBase } from "@/annotate/edits.ts";
import type { BaseImage, ImageEdit } from "@/annotate/edits.ts";
import { ANNOTATION_VERSION, EDITED_VERSION, ORIGINAL_ROLE, drawLayers, editableLayers, originalFile } from "@/annotate/layers.ts";
import type { Layer } from "@/annotate/layers.ts";
import { sanitizeAssetName } from "@/document/fileNames.ts";
import type { StagedAsset } from "@/host.ts";
import { decodeImage, encodeCanvas } from "@/assets/imageCopy.ts";
import { mimeFor } from "@/assets/media.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { AssociatedFile, ChipImage, Fields } from "@/document/model.ts";

const JPEG_QUALITY = 0.92;

export type StageFile = (file: { name: string; blob: Blob }) => Promise<StagedAsset>;
export type ConfirmFiles = (files: { name: string; bytes: number }[]) => boolean | Promise<boolean>;

interface AnnotationSource {
  stagedName: string;
  assetName: string;
}

export interface AnnotationSession {
  item: ChipInfo;
  original: AssociatedFile | null;
  source: AnnotationSource;
  bytes: Uint8Array;
  type: string;
  layers: Layer[];
  edits: ImageEdit[];
  image: HTMLImageElement;
  width: number;
  height: number;
}

/** Returns null when this version cannot edit the chip without losing part of it. */
export async function openAnnotation(item: ChipInfo, readAsset: (stagedName: string) => Promise<Uint8Array>): Promise<AnnotationSession | null> {
  const { annotation } = item.extra;
  const layers = editableLayers(annotation);
  const edits = editableEdits(annotation);
  const original = annotation ? originalFile(item.files) : null;
  const hasUnknownSource = annotation ? !original?.stagedName : item.files.length > 0;
  if (!layers || !edits || hasUnknownSource) return null;
  const source = original as AnnotationSource | null ?? { stagedName: item.staged, assetName: item.name };
  const bytes = await readAsset(source.stagedName);
  const type = mimeFor(source.assetName);
  const decoded = await decodeImage({ bytes, type, width: item.imageWidth, height: item.imageHeight });
  // Edits use the size the original had then: engines disagree about an SVG without a size of its own.
  const { width, height } = (annotation as Fields | undefined)?.version === EDITED_VERSION ? annotation as unknown as BaseImage : decoded;
  const hasOwnSize = type !== "image/svg+xml" && decoded.image.naturalWidth > 0;
  if (hasOwnSize && (width !== decoded.width || height !== decoded.height)) return null;
  return { item, original, source, bytes, type, layers, edits, image: decoded.image, width: Math.round(width), height: Math.round(height) };
}

function flatten({ image, width, height }: BaseImage, layers: readonly Layer[]): Promise<Blob> {
  const canvas = image.ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.drawImage(image, 0, 0, width, height);
  drawLayers(context, layers);
  return encodeCanvas(canvas);
}

const withExtension = (name: string, ext: string): string => sanitizeAssetName(`${name.replace(/\.[^.]*$/, "")}.${ext}`, ext);

/** An edited photo stays a JPEG, because as a PNG it would be several times larger. */
async function encodeEdited({ source, type }: { source: AnnotationSource; type: string }, canvas: HTMLCanvasElement): Promise<{ name: string; blob: Blob }> {
  if (type !== "image/jpeg") return { name: withExtension(source.assetName, "png"), blob: await encodeCanvas(canvas) };
  const blob = await encodeCanvas(canvas, type, JPEG_QUALITY);
  return { name: withExtension(source.assetName, blob.type === type ? "jpg" : "png"), blob };
}

interface AppliedState {
  layers: readonly Layer[];
  edits: readonly ImageEdit[];
  /** The edited image takes the place of the original, so what the edits hide cannot be recovered. */
  discardOriginal?: boolean;
}

/**
 * Chip image for the edited state, or null when the user declines a size warning. Without layers
 * and edits the chip shows the original itself.
 */
export async function annotatedImage(
  session: AnnotationSession,
  { layers, edits, discardOriginal = false }: AppliedState,
  { stageFile, confirmFiles }: { stageFile: StageFile; confirmFiles: ConfirmFiles },
): Promise<Partial<ChipImage> | null> {
  const { item, original, source, bytes, type } = session;
  const { annotation, ...extra } = item.extra;
  const { width: _width, height: _height, edits: _edits, ...annotationFields } = (annotation ?? {}) as Fields;
  const files = item.files.filter((file) => file !== original);
  const base = editedBase(session, edits);
  const { width, height } = base;
  const stage = async ({ name, blob }: { name: string; blob: Blob }) => {
    const { stagedName, sizeBytes } = await stageFile({ name, blob });
    return { stagedName, assetName: name, sizeBytes };
  };
  // Every image and every original gets a file of its own: readers drop an associated file that is
  // also the image of another chip, so sharing the bytes with a copy would lose its original.
  const stageSource = () => stage({ name: source.assetName, blob: new Blob([bytes as BlobPart], { type }) });
  if (!layers.length && !edits.length) {
    const image = original ? await stageSource() : { stagedName: source.stagedName, assetName: source.assetName, sizeBytes: item.size };
    return { ...image, width, height, files, extra };
  }

  const keepsEdits = edits.length > 0 && !discardOriginal;
  const needsEdited = edits.length > 0 && (discardOriginal || !layers.length);
  const edited = needsEdited ? await encodeEdited(session, base.image as HTMLCanvasElement) : null;
  const flat = layers.length ? { name: withExtension(source.assetName, "png"), blob: await flatten(base, layers) } : null;
  const added = [edited, flat].filter(Boolean) as { name: string; blob: Blob }[];
  if (!(await confirmFiles(added.map(({ name, blob }) => ({ name, bytes: blob.size }))))) return null;

  const image = await stage((flat ?? edited) as { name: string; blob: Blob });
  if (!flat && !keepsEdits) return { ...image, width, height, files, extra };
  const kept = keepsEdits
    ? { version: EDITED_VERSION, width: session.width, height: session.height, layers, edits }
    : { version: ANNOTATION_VERSION, layers };
  return {
    ...image,
    width,
    height,
    files: [...files, await keptOriginal()],
    extra: { ...extra, annotation: { ...annotationFields, ...kept } },
  };

  async function keptOriginal(): Promise<AssociatedFile> {
    const replacement = discardOriginal ? edited : null;
    if (original && !replacement) return original;
    const copy = replacement ? await stage(replacement) : await stageSource();
    return { ...original, archivePath: `assets/${copy.assetName}`, assetName: copy.assetName, stagedName: copy.stagedName, stagedSize: copy.sizeBytes, role: ORIGINAL_ROLE };
  }
}
