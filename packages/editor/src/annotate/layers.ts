// Vector layers of an annotated image, in pixels of the original. They come from a note file, so
// nothing is drawn or edited until every layer has been validated.
import { isDarkColor } from "@/editor/theme.ts";
import type { AssociatedFile, Fields } from "@/document/model.ts";

export const ANNOTATION_VERSION = 1;
/** With `edits`. A reader that ignored them would show what they hide and misplace the layers. */
export const EDITED_VERSION = 2;
export const ORIGINAL_ROLE = "original";
const MAX_LAYERS = 5000;
const MAX_COORDINATE = 1e6;
const MAX_POINTS = 500_000;
export const MAX_TEXT_LENGTH = 2000;
export const TEXT_FONT = "system-ui, sans-serif";
export const LINE_HEIGHT = 1.2;
const MAX_NUMBER = 9999;
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export interface Point {
  x: number;
  y: number;
}

export interface ArrowLayer extends Fields {
  type: "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}

export interface RectLayer extends Fields {
  type: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  width: number;
}

export interface PenLayer extends Fields {
  type: "pen";
  points: number[];
  color: string;
  width: number;
}

export interface TextLayer extends Fields {
  type: "text";
  x: number;
  y: number;
  text: string;
  size: number;
  color: string;
  width?: number;
}

export interface NumberLayer extends Fields {
  type: "number";
  x: number;
  y: number;
  n: number;
  radius: number;
  color: string;
  width?: number;
}

export type Layer = ArrowLayer | RectLayer | PenLayer | TextLayer | NumberLayer;

const isCoordinate = (value: unknown): value is number => Number.isFinite(value) && Math.abs(value as number) <= MAX_COORDINATE;

const isSize = (value: unknown): value is number => isCoordinate(value) && value > 0;
const hasCoordinates = (layer: Fields, ...keys: string[]): boolean => keys.every((key) => isCoordinate(layer[key]));

function hasKnownShape(layer: Fields): layer is Layer {
  switch (layer?.type) {
    case "arrow": return isSize(layer.width) && hasCoordinates(layer, "x1", "y1", "x2", "y2");
    case "rect": return isSize(layer.width) && hasCoordinates(layer, "x", "y", "w", "h");
    case "pen": return isSize(layer.width) && Array.isArray(layer.points)
      && layer.points.length >= 2 && layer.points.length % 2 === 0 && layer.points.every(isCoordinate);
    case "text": return isSize(layer.size) && hasCoordinates(layer, "x", "y")
      && typeof layer.text === "string" && layer.text.length <= MAX_TEXT_LENGTH;
    case "number": return isSize(layer.radius) && hasCoordinates(layer, "x", "y")
      && Number.isInteger(layer.n) && (layer.n as number) >= 1 && (layer.n as number) <= MAX_NUMBER;
    default: return false;
  }
}

const isKnownLayer = (layer: Fields): layer is Layer => hasKnownShape(layer) && HEX_COLOR.test(layer.color);

const pointCount = (layers: readonly { points?: { length?: number } }[]): number => layers.reduce((total, layer) => total + (layer?.points?.length ?? 0) / 2, 0);

/**
 * Layers this version can edit, or null when the annotation is newer or malformed. Editing those
 * would redraw the image without what we do not understand.
 */
export function editableLayers(annotation: unknown): Layer[] | null {
  if (annotation == null) return [];
  const { version, layers } = annotation as Fields;
  if ((version !== ANNOTATION_VERSION && version !== EDITED_VERSION) || !Array.isArray(layers) || layers.length > MAX_LAYERS) return null;
  if (!(pointCount(layers) <= MAX_POINTS)) return null;
  return layers.every(isKnownLayer) ? layers : null;
}

export function originalFile(files: readonly AssociatedFile[] | null | undefined): AssociatedFile | null {
  return (files ?? []).find((file) => file.role === ORIGINAL_ROLE) ?? null;
}

/** Layer for a drag between two points, or null when it is too short to be intentional. */
export function shapeFromDrag(type: string, from: Point, to: Point, { color, width }: { color: string; width: number }): ArrowLayer | RectLayer | null {
  const [x1, y1, x2, y2] = [from.x, from.y, to.x, to.y].map(Math.round);
  if (Math.hypot(x2 - x1, y2 - y1) < Math.max(2, width)) return null;
  if (type === "arrow") return { type, x1, y1, x2, y2, color, width };
  return { type: "rect", x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), color, width };
}

/** Next number of the sequence, so erasing or undoing the last one gives it back. */
export function nextNumber(layers: readonly Layer[]): number {
  const last = Math.max(0, ...layers.filter((layer): layer is NumberLayer => layer.type === "number").map((layer) => layer.n));
  return Math.min(MAX_NUMBER, last + 1);
}

const roundToTenth = (value: number): number => Math.round(value * 10) / 10;

/** Adds a point to a pen stroke in place unless it is closer than `spacing` to the last one. */
export function extendStroke(points: number[], { x, y }: Point, spacing: number): void {
  if (points.length && Math.hypot(x - (points.at(-2) as number), y - (points.at(-1) as number)) < spacing) return;
  points.push(roundToTenth(x), roundToTenth(y));
}

/** Size of a text layer and the offset of its first baseline, laid out like CSS does. */
export function measureTextLayer(context: CanvasRenderingContext2D, { text, size }: { text: string; size: number }): { lines: string[]; lineHeight: number; baseline: number; width: number; height: number } {
  context.font = `${size}px ${TEXT_FONT}`;
  const lines = text.split("\n");
  const { fontBoundingBoxAscent: ascent = size * 0.8, fontBoundingBoxDescent: descent = size * 0.2 } = context.measureText("x");
  const lineHeight = size * LINE_HEIGHT;
  return {
    lines,
    lineHeight,
    baseline: (lineHeight - ascent - descent) / 2 + ascent,
    width: Math.max(...lines.map((line) => context.measureText(line).width)),
    height: lineHeight * lines.length,
  };
}

function drawText(context: CanvasRenderingContext2D, layer: TextLayer): void {
  const { lines, lineHeight, baseline } = measureTextLayer(context, layer);
  context.textBaseline = "alphabetic";
  lines.forEach((line, index) => context.fillText(line, layer.x, layer.y + baseline + index * lineHeight));
}

function drawPen(context: CanvasRenderingContext2D, { points }: PenLayer): void {
  context.beginPath();
  context.moveTo(points[0], points[1]);
  // Curves through the midpoints hide the corners between samples.
  for (let i = 2; i < points.length - 2; i += 2) {
    context.quadraticCurveTo(points[i], points[i + 1], (points[i] + points[i + 2]) / 2, (points[i + 1] + points[i + 3]) / 2);
  }
  context.lineTo(points.at(-2) as number, points.at(-1) as number);
  context.stroke();
}

function drawNumber(context: CanvasRenderingContext2D, { x, y, n, radius, color }: NumberLayer): void {
  const ink = isDarkColor(color) ? "#ffffff" : "#000000";
  const text = String(n);
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
  // The ring keeps the circle visible over an area of its own color.
  context.strokeStyle = ink;
  context.lineWidth = radius * 0.12;
  context.beginPath();
  context.arc(x, y, radius * 0.88, 0, Math.PI * 2);
  context.stroke();
  context.fillStyle = ink;
  context.font = `bold ${radius * (text.length < 3 ? 1.05 : 2.4 / text.length)}px ${TEXT_FONT}`;
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  const { actualBoundingBoxAscent: ascent = radius * 0.75, actualBoundingBoxDescent: descent = 0 } = context.measureText(text);
  context.fillText(text, x, y + (ascent - descent) / 2);
}

type LayerDraw = { [K in Layer["type"]]: (context: CanvasRenderingContext2D, layer: Extract<Layer, { type: K }>) => void };

const DRAW: LayerDraw = {
  arrow: drawArrow,
  rect: (context, { x, y, w, h }) => context.strokeRect(x, y, w, h),
  pen: drawPen,
  text: drawText,
  number: drawNumber,
};

function drawArrow(context: CanvasRenderingContext2D, { x1, y1, x2, y2, width }: ArrowLayer): void {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const head = Math.min(width * 5, length);
  const along = (distance: number, side = 0): [number, number] => [
    x2 - distance * Math.cos(angle) - side * Math.sin(angle),
    y2 - distance * Math.sin(angle) + side * Math.cos(angle),
  ];
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(...along(head * 0.8));
  context.stroke();
  context.beginPath();
  context.moveTo(x2, y2);
  context.lineTo(...along(head, head * 0.5));
  context.lineTo(...along(head, -head * 0.5));
  context.closePath();
  context.fill();
}

export function drawLayers(context: CanvasRenderingContext2D, layers: readonly Layer[]): void {
  for (const layer of layers) {
    context.save();
    context.strokeStyle = layer.color;
    context.fillStyle = layer.color;
    context.lineWidth = layer.width ?? 1;
    context.lineCap = "round";
    context.lineJoin = "round";
    (DRAW[layer.type] as (context: CanvasRenderingContext2D, layer: Layer) => void)(context, layer);
    context.restore();
  }
}

function distanceToSegment(point: Point, [x1, y1, x2, y2]: number[]): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const squared = dx * dx + dy * dy;
  const along = squared ? ((point.x - x1) * dx + (point.y - y1) * dy) / squared : 0;
  const t = Math.max(0, Math.min(1, along));
  return Math.hypot(point.x - (x1 + t * dx), point.y - (y1 + t * dy));
}

function segmentsOf(layer: ArrowLayer | RectLayer | PenLayer): number[][] {
  if (layer.type === "arrow") return [[layer.x1, layer.y1, layer.x2, layer.y2]];
  if (layer.type === "pen") {
    const { points } = layer;
    if (points.length === 2) return [[...points, ...points]];
    return Array.from({ length: points.length / 2 - 1 }, (_, i) => points.slice(i * 2, i * 2 + 4));
  }
  const { x, y, w, h } = layer;
  return [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]];
}

export function layerBounds(context: CanvasRenderingContext2D, layer: Layer): { left: number; top: number; right: number; bottom: number } {
  if (layer.type === "number") {
    const { x, y, radius } = layer;
    return { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius };
  }
  if (layer.type === "text") {
    const { width, height } = measureTextLayer(context, layer);
    return { left: layer.x, top: layer.y, right: layer.x + width, bottom: layer.y + height };
  }
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const [x1, y1, x2, y2] of segmentsOf(layer)) {
    bounds.left = Math.min(bounds.left, x1, x2);
    bounds.top = Math.min(bounds.top, y1, y2);
    bounds.right = Math.max(bounds.right, x1, x2);
    bounds.bottom = Math.max(bounds.bottom, y1, y2);
  }
  return bounds;
}

export function moveLayer(layer: Layer, dx: number, dy: number): Layer {
  if (layer.type === "pen") return { ...layer, points: layer.points.map((value, i) => roundToTenth(value + (i % 2 ? dy : dx))) };
  if (layer.type === "arrow") return { ...layer, x1: layer.x1 + dx, y1: layer.y1 + dy, x2: layer.x2 + dx, y2: layer.y2 + dy };
  return { ...layer, x: layer.x + dx, y: layer.y + dy };
}

function isTextAt(context: CanvasRenderingContext2D, layer: Layer, point: Point, tolerance: number): boolean {
  const { left, top, right, bottom } = layerBounds(context, layer);
  return point.x >= left - tolerance && point.x <= right + tolerance
    && point.y >= top - tolerance && point.y <= bottom + tolerance;
}

/** Index of the topmost layer within `tolerance` of the point, or -1. */
export function layerAt(context: CanvasRenderingContext2D, layers: readonly Layer[], point: Point, tolerance: number): number {
  return layers.findLastIndex((layer) => {
    if (layer.type === "text") return isTextAt(context, layer, point, tolerance);
    if (layer.type === "number") return Math.hypot(point.x - layer.x, point.y - layer.y) <= layer.radius + tolerance;
    return segmentsOf(layer).some((segment) => distanceToSegment(point, segment) <= layer.width / 2 + tolerance);
  });
}

/** Undo history over immutable states. */
export function createAnnotationHistory<T>(initial: T) {
  let states: T[] = [initial];
  let index = 0;
  return {
    get state(): T { return states[index]; },
    get canUndo(): boolean { return index > 0; },
    get canRedo(): boolean { return index < states.length - 1; },
    get dirty(): boolean { return states[index] !== initial; },
    push(state: T): void {
      states = [...states.slice(0, index + 1), state];
      index += 1;
    },
    undo(): void { if (index > 0) index -= 1; },
    redo(): void { if (index < states.length - 1) index += 1; },
  };
}
