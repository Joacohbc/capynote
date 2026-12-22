// Opens a chip image for annotation and turns the edited layers into the chip's next image.
import { editedBase } from "@/annotate/edits.js";
import { ANNOTATION_VERSION, ORIGINAL_ROLE, drawLayers, editableLayers, originalFile } from "@/annotate/layers.js";
import { sanitizeAssetName } from "@/doc.js";
import { decodeImage, encodeCanvas } from "@/imageCopy.js";
import { mimeFor } from "@/media.js";

const JPEG_QUALITY = 0.92;

/** Returns null when this version cannot edit the chip without losing part of it. */
export async function openAnnotation(item, readAsset) {
  const { annotation } = item.extra;
  const layers = editableLayers(annotation);
  const original = annotation ? originalFile(item.files) : null;
  const hasUnknownSource = annotation ? !original?.stagedName : item.files.length > 0;
  if (!layers || hasUnknownSource) return null;
  const source = original ?? { stagedName: item.staged, assetName: item.name };
  const bytes = await readAsset(source.stagedName);
  const type = mimeFor(source.assetName);
  const decoded = await decodeImage({ bytes, type, width: item.imageWidth, height: item.imageHeight });
  return { item, original, source, bytes, type, layers, ...decoded };
}

function flatten({ image, width, height }, layers) {
  const canvas = image.ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, width, height);
  drawLayers(context, layers);
  return encodeCanvas(canvas);
}

const withExtension = (name, ext) => sanitizeAssetName(`${name.replace(/\.[^.]*$/, "")}.${ext}`, ext);

/** An edited photo stays a JPEG, because as a PNG it would be several times larger. */
async function encodeOriginal({ source, type }, canvas) {
  if (type !== "image/jpeg") return { name: withExtension(source.assetName, "png"), blob: await encodeCanvas(canvas) };
  const blob = await encodeCanvas(canvas, type, JPEG_QUALITY);
  return { name: withExtension(source.assetName, blob.type === type ? "jpg" : "png"), blob };
}

/**
 * Chip image for the edited state, or null when the user declines a size warning. Edits replace the
 * original; without layers the chip shows the original itself.
 */
export async function annotatedImage(session, { layers, edits }, { stageFile, confirmFiles }) {
  const { item, original, source, bytes, type } = session;
  const { annotation, ...extra } = item.extra;
  const files = item.files.filter((file) => file !== original);
  const base = editedBase(session, edits);
  const { width, height } = base;
  if (!layers.length && !edits.length) {
    return { stagedName: source.stagedName, assetName: source.assetName, sizeBytes: original?.stagedSize ?? item.size, width, height, files, extra };
  }

  const edited = edits.length ? await encodeOriginal(session, base.image) : null;
  const flat = layers.length ? { name: withExtension(source.assetName, "png"), blob: await flatten(base, layers) } : null;
  const added = [edited, flat].filter(Boolean);
  if (!(await confirmFiles(added.map(({ name, blob }) => ({ name, bytes: blob.size }))))) return null;

  const stage = async ({ name, blob }) => {
    const { stagedName, sizeBytes } = await stageFile({ name, blob });
    return { stagedName, assetName: name, sizeBytes };
  };
  if (!flat) return { ...await stage(edited), width, height, files, extra };
  const image = await stage(flat);
  return {
    ...image,
    width,
    height,
    files: [...files, await keptOriginal()],
    extra: { ...extra, annotation: { ...annotation, version: ANNOTATION_VERSION, layers } },
  };

  async function keptOriginal() {
    if (original && !edited) return original;
    // A copy of its own: readers drop an associated file that is also the image of another chip, so
    // sharing the bytes with an unannotated duplicate would lose the original on the next open.
    const copy = await stage(edited ?? { name: source.assetName, blob: new Blob([bytes], { type }) });
    return { ...original, archivePath: `assets/${copy.assetName}`, assetName: copy.assetName, stagedName: copy.stagedName, stagedSize: copy.sizeBytes, role: ORIGINAL_ROLE };
  }
}
