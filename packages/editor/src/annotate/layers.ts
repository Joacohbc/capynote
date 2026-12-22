// Vector layers of an annotated image, in pixels of the original. They come from a note file, so
// nothing is drawn or edited until every layer has been validated.
import { isDarkColor } from "@/editor/theme.ts";

export const ANNOTATION_VERSION = 1;
export const ORIGINAL_ROLE = "original";
const MAX_LAYERS = 5000;
const MAX_COORDINATE = 1e6;
const MAX_POINTS = 500_000;
export const MAX_TEXT_LENGTH = 2000;
export const TEXT_FONT = "system-ui, sans-serif";
export const LINE_HEIGHT = 1.2;
const MAX_NUMBER = 9999;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const isCoordinate = (value) => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;

const isSize = (value) => isCoordinate(value) && value > 0;
const hasCoordinates = (layer, ...keys) => keys.every((key) => isCoordinate(layer[key]));

function hasKnownShape(layer) {
  switch (layer?.type) {
    case "arrow": return isSize(layer.width) && hasCoordinates(layer, "x1", "y1", "x2", "y2");
    case "rect": return isSize(layer.width) && hasCoordinates(layer, "x", "y", "w", "h");
    case "pen": return isSize(layer.width) && Array.isArray(layer.points)
      && layer.points.length >= 2 && layer.points.length % 2 === 0 && layer.points.every(isCoordinate);
    case "text": return isSize(layer.size) && hasCoordinates(layer, "x", "y")
      && typeof layer.text === "string" && layer.text.length <= MAX_TEXT_LENGTH;
    case "number": return isSize(layer.radius) && hasCoordinates(layer, "x", "y")
      && Number.isInteger(layer.n) && layer.n >= 1 && layer.n <= MAX_NUMBER;
    default: return false;
  }
}

const isKnownLayer = (layer) => hasKnownShape(layer) && HEX_COLOR.test(layer.color);

const pointCount = (layers) => layers.reduce((total, layer) => total + (layer?.points?.length ?? 0) / 2, 0);

/**
 * Layers this version can edit, or null when the annotation is newer or malformed. Editing those
 * would redraw the image without what we do not understand.
 */
export function editableLayers(annotation) {
  if (annotation == null) return [];
  const { version, layers } = annotation;
  if (version !== ANNOTATION_VERSION || !Array.isArray(layers) || layers.length > MAX_LAYERS) return null;
  if (!(pointCount(layers) <= MAX_POINTS)) return null;
  return layers.every(isKnownLayer) ? layers : null;
}

export function originalFile(files) {
  return (files ?? []).find((file) => file.role === ORIGINAL_ROLE) ?? null;
}

/** Layer for a drag between two points, or null when it is too short to be intentional. */
export function shapeFromDrag(type, from, to, { color, width }) {
  const [x1, y1, x2, y2] = [from.x, from.y, to.x, to.y].map(Math.round);
  if (Math.hypot(x2 - x1, y2 - y1) < Math.max(2, width)) return null;
  if (type === "arrow") return { type, x1, y1, x2, y2, color, width };
  return { type: "rect", x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), color, width };
}

/** Next number of the sequence, so erasing or undoing the last one gives it back. */
export function nextNumber(layers) {
  const last = Math.max(0, ...layers.filter((layer) => layer.type === "number").map((layer) => layer.n));
  return Math.min(MAX_NUMBER, last + 1);
}

const roundToTenth = (value) => Math.round(value * 10) / 10;

/** Adds a point to a pen stroke in place unless it is closer than `spacing` to the last one. */
export function extendStroke(points, { x, y }, spacing) {
  if (points.length && Math.hypot(x - points.at(-2), y - points.at(-1)) < spacing) return;
  points.push(roundToTenth(x), roundToTenth(y));
}

/** Size of a text layer and the offset of its first baseline, laid out like CSS does. */
export function measureTextLayer(context, { text, size }) {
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

function drawText(context, layer) {
  const { lines, lineHeight, baseline } = measureTextLayer(context, layer);
  context.textBaseline = "alphabetic";
  lines.forEach((line, index) => context.fillText(line, layer.x, layer.y + baseline + index * lineHeight));
}

function drawPen(context, { points }) {
  context.beginPath();
  context.moveTo(points[0], points[1]);
  // Curves through the midpoints hide the corners between samples.
  for (let i = 2; i < points.length - 2; i += 2) {
    context.quadraticCurveTo(points[i], points[i + 1], (points[i] + points[i + 2]) / 2, (points[i + 1] + points[i + 3]) / 2);
  }
  context.lineTo(points.at(-2), points.at(-1));
  context.stroke();
}

function drawNumber(context, { x, y, n, radius, color }) {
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

const DRAW = {
  arrow: drawArrow,
  rect: (context, { x, y, w, h }) => context.strokeRect(x, y, w, h),
  pen: drawPen,
  text: drawText,
  number: drawNumber,
};

function drawArrow(context, { x1, y1, x2, y2, width }) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const head = Math.min(width * 5, length);
  const along = (distance, side = 0) => [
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

export function drawLayers(context, layers) {
  for (const layer of layers) {
    context.save();
    context.strokeStyle = layer.color;
    context.fillStyle = layer.color;
    context.lineWidth = layer.width ?? 1;
    context.lineCap = "round";
    context.lineJoin = "round";
    DRAW[layer.type](context, layer);
    context.restore();
  }
}

function distanceToSegment(point, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const squared = dx * dx + dy * dy;
  const along = squared ? ((point.x - x1) * dx + (point.y - y1) * dy) / squared : 0;
  const t = Math.max(0, Math.min(1, along));
  return Math.hypot(point.x - (x1 + t * dx), point.y - (y1 + t * dy));
}

function segmentsOf(layer) {
  if (layer.type === "arrow") return [[layer.x1, layer.y1, layer.x2, layer.y2]];
  if (layer.type === "pen") {
    const { points } = layer;
    if (points.length === 2) return [[...points, ...points]];
    return Array.from({ length: points.length / 2 - 1 }, (_, i) => points.slice(i * 2, i * 2 + 4));
  }
  const { x, y, w, h } = layer;
  return [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]];
}

export function layerBounds(context, layer) {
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

export function moveLayer(layer, dx, dy) {
  if (layer.type === "pen") return { ...layer, points: layer.points.map((value, i) => roundToTenth(value + (i % 2 ? dy : dx))) };
  if (layer.type === "arrow") return { ...layer, x1: layer.x1 + dx, y1: layer.y1 + dy, x2: layer.x2 + dx, y2: layer.y2 + dy };
  return { ...layer, x: layer.x + dx, y: layer.y + dy };
}

function isTextAt(context, layer, point, tolerance) {
  const { left, top, right, bottom } = layerBounds(context, layer);
  return point.x >= left - tolerance && point.x <= right + tolerance
    && point.y >= top - tolerance && point.y <= bottom + tolerance;
}

/** Index of the topmost layer within `tolerance` of the point, or -1. */
export function layerAt(context, layers, point, tolerance) {
  return layers.findLastIndex((layer) => {
    if (layer.type === "text") return isTextAt(context, layer, point, tolerance);
    if (layer.type === "number") return Math.hypot(point.x - layer.x, point.y - layer.y) <= layer.radius + tolerance;
    return segmentsOf(layer).some((segment) => distanceToSegment(point, segment) <= layer.width / 2 + tolerance);
  });
}

/** Undo history over immutable states. */
export function createAnnotationHistory(initial) {
  let states = [initial];
  let index = 0;
  return {
    get state() { return states[index]; },
    get canUndo() { return index > 0; },
    get canRedo() { return index < states.length - 1; },
    get dirty() { return states[index] !== initial; },
    push(state) {
      states = [...states.slice(0, index + 1), state];
      index += 1;
    },
    undo() { if (index > 0) index -= 1; },
    redo() { if (index < states.length - 1) index += 1; },
  };
}
