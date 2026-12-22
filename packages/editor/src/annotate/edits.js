// Edits that change the original itself: pixelating and cropping. They exist only while annotating;
// applying them replaces the original, so what they hide cannot be recovered from the chip.
import { layerBounds, moveLayer } from "@/annotate/layers.js";

const MIN_SIDE = 4;

/** Whole-pixel area of a drag inside the image, or null when it is too small to be intentional. */
export function areaFromDrag(from, to, { width, height }) {
  const x = Math.max(0, Math.floor(Math.min(from.x, to.x)));
  const y = Math.max(0, Math.floor(Math.min(from.y, to.y)));
  const w = Math.min(width, Math.ceil(Math.max(from.x, to.x))) - x;
  const h = Math.min(height, Math.ceil(Math.max(from.y, to.y))) - y;
  return w < MIN_SIDE || h < MIN_SIDE ? null : { x, y, w, h };
}

/** Blocks grow with the area, so a line of text never keeps more than three rows of detail. */
export function blockSize({ w, h }, unit) {
  return Math.max(8, Math.round(unit * 8), Math.ceil(Math.min(w, h) / 3));
}

function pixelate(canvas, { x, y, w, h, block }) {
  const small = canvas.ownerDocument.createElement("canvas");
  small.width = Math.ceil(w / block);
  small.height = Math.ceil(h / block);
  small.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = false;
  // Without clearing, a translucent image would show the original through its blocks.
  context.clearRect(x, y, w, h);
  context.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
  return canvas;
}

function copyArea(source, { x, y, w, h }) {
  const canvas = source.ownerDocument.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(source, x, y, w, h, 0, 0, w, h);
  return canvas;
}

/** The image after its edits: `{ image, width, height }`, untouched when there are none. */
export function editedBase({ image, width, height }, edits) {
  if (!edits.length) return { image, width, height };
  let canvas = image.ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(image, 0, 0, width, height);
  for (const edit of edits) canvas = edit.type === "crop" ? copyArea(canvas, edit) : pixelate(canvas, edit);
  return { image: canvas, width: canvas.width, height: canvas.height };
}

/** Layers in the coordinates of the cropped image, without the ones left completely outside. */
export function cropLayers(context, layers, { x, y, w, h }) {
  return layers.map((layer) => moveLayer(layer, -x, -y)).filter((layer) => {
    const bounds = layerBounds(context, layer);
    return bounds.right >= 0 && bounds.bottom >= 0 && bounds.left <= w && bounds.top <= h;
  });
}
