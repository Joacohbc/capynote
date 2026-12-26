// Edits of the image itself: pixelating, cropping and adding space. A chip keeps them next to its
// original, so they can be undone later, unless the user asks to discard what they hide.
import { EDITED_VERSION, HEX_COLOR, layerBounds, moveLayer } from "@/annotate/layers.ts";
import type { Layer, Point } from "@/annotate/layers.ts";
import type { Fields } from "@/document/model.ts";

interface EditedState {
  layers: Layer[];
  edits: ImageEdit[];
}

const MIN_SIDE = 4;
const MAX_EXPANDED_SIDE = 8192;
const MAX_EXPANDED_AREA = MAX_EXPANDED_SIDE ** 2;
const MAX_ORIGINAL_SIDE = 65_535;
const MAX_ORIGINAL_AREA = 2 ** 28;
/** Pixels drawn by all the edits together, so a note cannot freeze the annotator when it opens. */
const MAX_WORK = 2 ** 30;
const MAX_EDITS = 200;

export type Side = "left" | "top" | "right" | "bottom";

export interface BaseImage {
  image: HTMLImageElement | HTMLCanvasElement;
  width: number;
  height: number;
}

interface CropEdit {
  type: "crop";
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PixelateEdit {
  type: "pixelate";
  x: number;
  y: number;
  w: number;
  h: number;
  block: number;
}

interface ExpandEdit {
  type: "expand";
  left: number;
  top: number;
  right: number;
  bottom: number;
  color: string | null;
}

export type ImageEdit = CropEdit | PixelateEdit | ExpandEdit;

/** State without the last image edit, with the layers back over the same content. */
export function withoutLastEdit(state: EditedState): EditedState {
  const { layers, edits } = state;
  const last = edits.at(-1);
  if (!last) return state;
  const remaining = edits.slice(0, -1);
  if (last.type === "pixelate") return { layers, edits: remaining };
  const [dx, dy] = last.type === "crop" ? [last.x, last.y] : [-last.left, -last.top];
  return { layers: layers.map((layer) => moveLayer(layer, dx, dy)), edits: remaining };
}

type Size = Pick<BaseImage, "width" | "height">;

const isWhole = (value: unknown, min: number): value is number => Number.isSafeInteger(value) && (value as number) >= min;

function isInside({ x, y, w, h }: Fields, { width, height }: Size): boolean {
  return isWhole(x, 0) && isWhole(y, 0) && isWhole(w, 1) && isWhole(h, 1) && x + w <= width && y + h <= height;
}

function expandedSize({ left, top, right, bottom, color }: Fields, { width, height }: Size): Size | null {
  if (![left, top, right, bottom].every((side) => isWhole(side, 0))) return null;
  if (color !== null && !(typeof color === "string" && HEX_COLOR.test(color))) return null;
  const size = { width: width + (left as number) + (right as number), height: height + (top as number) + (bottom as number) };
  const isTooLong = (size.width > width && size.width > MAX_EXPANDED_SIDE) || (size.height > height && size.height > MAX_EXPANDED_SIDE);
  return isTooLong || size.width * size.height > MAX_EXPANDED_AREA ? null : size;
}

/** Size of the image after an edit read from a note, or null when the edit is not valid for it. */
function sizeAfter(edit: Fields | null, size: Size): Size | null {
  switch (edit?.type) {
    case "crop": return isInside(edit, size) ? { width: edit.w as number, height: edit.h as number } : null;
    case "pixelate": return isInside(edit, size) && isWhole(edit.block, 1) ? size : null;
    case "expand": return expandedSize(edit, size);
    default: return null;
  }
}

/** Edits this version can repeat over the original, or null when it would show something else. */
export function editableEdits(annotation: unknown): ImageEdit[] | null {
  const { version, width, height, edits } = (annotation ?? {}) as Fields;
  if (version !== EDITED_VERSION) return [];
  if (!isWhole(width, 1) || !isWhole(height, 1) || Math.max(width, height) > MAX_ORIGINAL_SIDE || width * height > MAX_ORIGINAL_AREA) return null;
  if (!Array.isArray(edits) || edits.length > MAX_EDITS) return null;
  let size: Size | null = { width, height };
  let work = 0;
  for (const edit of edits as (Fields | null)[]) {
    size = sizeAfter(edit, size);
    if (!size) return null;
    const drawn = edit?.type === "pixelate" ? { width: edit.w as number, height: edit.h as number } : size;
    work += drawn.width * drawn.height;
    if (work > MAX_WORK) return null;
  }
  return edits as ImageEdit[];
}

/** Whole-pixel area of a drag inside the image, or null when it is too small to be intentional. */
export function areaFromDrag(from: Point, to: Point, { width, height }: Pick<BaseImage, "width" | "height">): { x: number; y: number; w: number; h: number } | null {
  const x = Math.max(0, Math.floor(Math.min(from.x, to.x)));
  const y = Math.max(0, Math.floor(Math.min(from.y, to.y)));
  const w = Math.min(width, Math.ceil(Math.max(from.x, to.x))) - x;
  const h = Math.min(height, Math.ceil(Math.max(from.y, to.y))) - y;
  return w < MIN_SIDE || h < MIN_SIDE ? null : { x, y, w, h };
}

/** Blocks grow with the area, so a line of text never keeps more than three rows of detail. */
export function blockSize({ w, h }: { w: number; h: number }, unit: number): number {
  return Math.max(8, Math.round(unit * 8), Math.ceil(Math.min(w, h) / 3));
}

function pixelate(canvas: HTMLCanvasElement, { x, y, w, h, block }: PixelateEdit): HTMLCanvasElement {
  const small = canvas.ownerDocument.createElement("canvas");
  small.width = Math.ceil(w / block);
  small.height = Math.ceil(h / block);
  (small.getContext("2d") as CanvasRenderingContext2D).drawImage(canvas, x, y, w, h, 0, 0, small.width, small.height);
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.imageSmoothingEnabled = false;
  // Without clearing, a translucent image would show the original through its blocks.
  context.clearRect(x, y, w, h);
  context.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
  return canvas;
}

function copyArea(source: HTMLCanvasElement, { x, y, w, h }: CropEdit): HTMLCanvasElement {
  const canvas = source.ownerDocument.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  (canvas.getContext("2d") as CanvasRenderingContext2D).drawImage(source, x, y, w, h, 0, 0, w, h);
  return canvas;
}

/** Space to add on one side, without making an image that canvases cannot hold. */
export function spaceOn(side: Side, amount: number, { width, height }: Pick<BaseImage, "width" | "height">): Record<Side, number> | null {
  const [current, other] = side === "left" || side === "right" ? [width, height] : [height, width];
  const longest = Math.min(MAX_EXPANDED_SIDE, Math.floor(MAX_EXPANDED_AREA / other));
  const size = Math.min(Math.round(amount), longest - current);
  return size > 0 ? { left: 0, top: 0, right: 0, bottom: 0, [side]: size } : null;
}

/** Middle color of the pixels on one side, or null when they are mostly transparent. */
export function edgeColor(side: Side, { image, width, height }: BaseImage): string | null {
  const isColumn = side === "left" || side === "right";
  const canvas = image.ownerDocument.createElement("canvas");
  canvas.width = isColumn ? 1 : width;
  canvas.height = isColumn ? height : 1;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  context.drawImage(image, side === "right" ? 1 - width : 0, side === "bottom" ? 1 - height : 0, width, height);
  return middleColor(context.getImageData(0, 0, canvas.width, canvas.height).data);
}

export function middleColor(data: ArrayLike<number>): string | null {
  const middle = (channel: number, pixels: number[]): number => pixels.map((at) => data[at + channel]).sort((a, b) => a - b)[Math.floor(pixels.length / 2)];
  const all = Array.from({ length: data.length / 4 }, (_, i) => i * 4);
  if (middle(3, all) < 128) return null;
  const opaque = all.filter((at) => data[at + 3] >= 128);
  return `#${[0, 1, 2].map((channel) => middle(channel, opaque).toString(16).padStart(2, "0")).join("")}`;
}

function addSpace(source: HTMLCanvasElement, { left, top, right, bottom, color }: ExpandEdit): HTMLCanvasElement {
  const canvas = source.ownerDocument.createElement("canvas");
  canvas.width = source.width + left + right;
  canvas.height = source.height + top + bottom;
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  if (color) {
    // Only the new area: a translucent image must not get a background.
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.clearRect(left, top, source.width, source.height);
  }
  context.drawImage(source, left, top);
  return canvas;
}

/** Added space hides nothing, unlike the other edits. */
export const hidesContent = (edits: readonly ImageEdit[]): boolean => edits.some(({ type }) => type !== "expand");

type ImageEditFn = { [K in ImageEdit["type"]]: (canvas: HTMLCanvasElement, edit: Extract<ImageEdit, { type: K }>) => HTMLCanvasElement };

const EDITS: ImageEditFn = { crop: copyArea, pixelate, expand: addSpace };

/** The image after its edits: `{ image, width, height }`, untouched when there are none. */
export function editedBase({ image, width, height }: BaseImage, edits: readonly ImageEdit[]): BaseImage {
  if (!edits.length) return { image, width, height };
  let canvas = image.ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  (canvas.getContext("2d") as CanvasRenderingContext2D).drawImage(image, 0, 0, width, height);
  for (const edit of edits) canvas = (EDITS[edit.type] as (canvas: HTMLCanvasElement, edit: ImageEdit) => HTMLCanvasElement)(canvas, edit);
  return { image: canvas, width: canvas.width, height: canvas.height };
}

/** Layers in the coordinates of the cropped image, without the ones left completely outside. */
export function cropLayers(context: CanvasRenderingContext2D, layers: readonly Layer[], { x, y, w, h }: { x: number; y: number; w: number; h: number }): Layer[] {
  return layers.map((layer) => moveLayer(layer, -x, -y)).filter((layer) => {
    const bounds = layerBounds(context, layer);
    return bounds.right >= 0 && bounds.bottom >= 0 && bounds.left <= w && bounds.top <= h;
  });
}
