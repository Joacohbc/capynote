// Opens a chip image for annotation and turns the edited layers into the chip's next image.
import { ANNOTATION_VERSION, ORIGINAL_ROLE, drawLayers, editableLayers, originalFile } from "@/annotate/layers.js";
import { sanitizeAssetName } from "@/doc.js";
import { canvasToPng, decodeImage } from "@/imageCopy.js";
import { mimeFor } from "@/media.js";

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
  return canvasToPng(canvas);
}

/**
 * Chip image for the edited layers, or null when the user declines a size warning. Without layers
 * the chip goes back to its original.
 */
export async function annotatedImage(session, layers, { stageFile, confirmFile }) {
  const { item, original, source, bytes, type, width, height } = session;
  const { annotation, ...extra } = item.extra;
  const files = item.files.filter((file) => file !== original);
  if (!layers.length) {
    return { stagedName: source.stagedName, assetName: source.assetName, sizeBytes: original?.stagedSize ?? item.size, width, height, files, extra };
  }
  const png = await flatten(session, layers);
  const assetName = sanitizeAssetName(`${source.assetName.replace(/\.[^.]*$/, "")}.png`, "png");
  if (!(await confirmFile(assetName, png.size))) return null;
  const flat = await stageFile({ name: assetName, blob: png });
  // A copy of its own: readers drop an associated file that is also the image of another chip, so
  // sharing the bytes with an unannotated duplicate would lose the original on the next open.
  const kept = original ?? await stageFile({ name: source.assetName, blob: new Blob([bytes], { type }) })
    .then((copy) => ({ archivePath: `assets/${source.assetName}`, assetName: source.assetName, stagedName: copy.stagedName, stagedSize: copy.sizeBytes, role: ORIGINAL_ROLE }));
  return {
    stagedName: flat.stagedName,
    assetName,
    sizeBytes: flat.sizeBytes,
    width,
    height,
    files: [...files, kept],
    extra: { ...extra, annotation: { ...annotation, version: ANNOTATION_VERSION, layers } },
  };
}
