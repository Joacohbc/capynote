// Vector layers of an annotated image, in pixels of the original. They come from a note file, so
// nothing is drawn or edited until every layer has been validated.
export const ANNOTATION_VERSION = 1;
export const ORIGINAL_ROLE = "original";
const MAX_LAYERS = 5000;
const MAX_COORDINATE = 1e6;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const COORDINATES = { arrow: ["x1", "y1", "x2", "y2"], rect: ["x", "y", "w", "h"] };

const isCoordinate = (value) => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;

function isKnownLayer(layer) {
  const keys = Object.hasOwn(COORDINATES, layer?.type) ? COORDINATES[layer.type] : null;
  return Boolean(keys)
    && keys.every((key) => isCoordinate(layer[key]))
    && HEX_COLOR.test(layer.color)
    && isCoordinate(layer.width) && layer.width > 0;
}

/**
 * Layers this version can edit, or null when the annotation is newer or malformed. Editing those
 * would redraw the image without what we do not understand.
 */
export function editableLayers(annotation) {
  if (annotation == null) return [];
  const { version, layers } = annotation;
  if (version !== ANNOTATION_VERSION || !Array.isArray(layers) || layers.length > MAX_LAYERS) return null;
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
    context.lineWidth = layer.width;
    context.lineCap = "round";
    context.lineJoin = "round";
    if (layer.type === "arrow") drawArrow(context, layer);
    else context.strokeRect(layer.x, layer.y, layer.w, layer.h);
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
  const { x, y, w, h } = layer;
  return [[x, y, x + w, y], [x + w, y, x + w, y + h], [x + w, y + h, x, y + h], [x, y + h, x, y]];
}

/** Index of the topmost layer whose stroke is within `tolerance` of the point, or -1. */
export function layerAt(layers, point, tolerance) {
  return layers.findLastIndex((layer) => segmentsOf(layer)
    .some((segment) => distanceToSegment(point, segment) <= layer.width / 2 + tolerance));
}

/** Undo history over immutable layer lists. */
export function createLayerHistory(initial) {
  let states = [initial];
  let index = 0;
  return {
    get layers() { return states[index]; },
    get canUndo() { return index > 0; },
    get canRedo() { return index < states.length - 1; },
    get dirty() { return states[index] !== initial; },
    push(layers) {
      states = [...states.slice(0, index + 1), layers];
      index += 1;
    },
    undo() { if (index > 0) index -= 1; },
    redo() { if (index < states.length - 1) index += 1; },
  };
}
