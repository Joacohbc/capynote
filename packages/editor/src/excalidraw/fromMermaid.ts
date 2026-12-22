// Turns the SVG that Mermaid writes into skeletons for Excalidraw's convertToExcalidrawElements.
// The SVG is only read, in an inert document; tags outside the ones below are ignored.
//
// This is our own code, older than our use of Excalidraw's official converter. mermaidShapes.ts tries that
// one first and comes here for the types that it only gives as a picture and the code that it rejects.
// See D35 in .docs/architecture.md and the comparison in .docs/third-party.md §1.4.
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";

const SHAPES = new Set(["rect", "circle", "ellipse", "line", "path", "polygon", "polyline"]);
const GROUPS = new Set(["svg", "g", "a"]);
const INK = "#1e1e1e";
const TRANSPARENT = "transparent";
const NUNITO = 6;
const DEFAULT_FONT_SIZE = 14;
const LINE_HEIGHT = 1.15;
// Distance from the top of a line to its baseline, in font sizes, for Nunito with that line height.
const BASELINE = 0.9;
const HANGING_TO_BASELINE = 0.75;
const CHAR_WIDTH = 0.6;
// Excalidraw leaves this much on each side of a text and wraps it inside the largest box of a shape.
const LABEL_PADDING = 5;
const LABEL_SCALE = { rectangle: 1, ellipse: Math.SQRT2, diamond: 2 };
const SAMPLE_LENGTH = 5;
const SHARP_RADIUS = 10;
const MAX_VALUE_LENGTH = 1000;

type Point = [number, number];
type Matrix = [number, number, number, number, number, number];
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Style {
  backgroundColor: string;
  strokeColor: string;
  fillStyle: "solid";
  strokeStyle: "solid" | "dashed";
  strokeWidth: number;
  opacity: number;
}
interface TextContent {
  text: string;
  fontSize: number;
  fontFamily: number;
  lineHeight: ExcalidrawTextElement["lineHeight"];
  strokeColor: string;
}
interface Arrowhead {
  center: Point;
  kind: "circle" | "bar" | "triangle";
  tip: Point | null;
}
export type Skeleton = ExcalidrawElementSkeleton;
type ContainerSkeleton = Skeleton & Box & { id: string; type: "rectangle" | "ellipse" | "diamond" };

// ── Values ──────────────────────────────────────────────────────────────────

function customProperties(root: Element): Map<string, string> {
  const entries = (root.getAttribute("style") ?? "").split(";").map((declaration): [string, string] => {
    const colon = declaration.indexOf(":");
    return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()];
  });
  return new Map(entries.filter(([name]) => name.startsWith("--")));
}

function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && (depth -= 1) === 0) return i;
  }
  return -1;
}

/** The value without `var()`, or null when a variable has no value. */
function expand(value: string, props: Map<string, string>, seen: string[] = []): string | null {
  const start = value.indexOf("var(");
  if (start < 0) return value;
  const end = closingParen(value, start + 3);
  if (end < 0 || value.length > MAX_VALUE_LENGTH) return null;
  const [name, ...fallback] = value.slice(start + 4, end).split(",");
  const key = name.trim();
  let inner = props.has(key) && !seen.includes(key) ? expand(props.get(key) as string, props, [...seen, key]) : null;
  if (inner === null && fallback.length) inner = expand(fallback.join(",").trim(), props, seen);
  return inner === null ? null : expand(value.slice(0, start) + inner + value.slice(end + 1), props, seen);
}

function mixColors(value: string): string | null {
  const match = /^color-mix\(in srgb,\s*(#[0-9a-f]{6})(?:\s+([\d.]+)%)?,\s*(#[0-9a-f]{6})\)$/i.exec(value);
  if (!match) return null;
  const weight = Math.min(100, Number(match[2] ?? 50)) / 100;
  const channels = [1, 3, 5].map((i) => {
    const [first, second] = [match[1], match[3]].map((color) => parseInt(color.slice(i, i + 2), 16));
    return Math.round(first * weight + second * (1 - weight)).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

const inherited = (element: Element, name: string): string | null => element.closest(`[${name}]`)?.getAttribute(name) ?? null;

/** A color Excalidraw can keep, "transparent", or `unknown` when it only makes sense inside the SVG. */
function colorOf(element: Element, name: string, props: Map<string, string>, unknown: string): string {
  const raw = inherited(element, name);
  if (raw === null) return name === "stroke" ? TRANSPARENT : unknown;
  const value = expand(raw, props)?.trim() ?? "";
  if (value === "none" || value === TRANSPARENT) return TRANSPARENT;
  if (/^#[0-9a-f]{3,8}$|^(rgb|hsl)a?\([\d\s.,%/]+\)$/i.test(value)) return value;
  if (/^[a-z]+$/i.test(value) && !/^(currentcolor|inherit|initial|unset)$/i.test(value)) return value;
  return mixColors(value) ?? unknown;
}

function numberOf(element: Element, name: string, props: Map<string, string>, fallback: number): number {
  const value = parseFloat(expand(inherited(element, name) ?? "", props) ?? "");
  return Number.isFinite(value) ? value : fallback;
}

const own = (element: Element, name: string): number => parseFloat(element.getAttribute(name) ?? "") || 0;

/** Colors and line of a shape, or null when it cannot be seen. */
function styleOf(element: Element, props: Map<string, string>): Style | null {
  const backgroundColor = colorOf(element, "fill", props, TRANSPARENT);
  const stroke = colorOf(element, "stroke", props, INK);
  const strokeColor = stroke === TRANSPARENT ? backgroundColor : stroke;
  if (strokeColor === TRANSPARENT) return null;
  const isDashed = /[1-9]/.test(expand(inherited(element, "stroke-dasharray") ?? "", props) ?? "");
  return {
    backgroundColor,
    strokeColor,
    fillStyle: "solid",
    strokeStyle: isDashed ? "dashed" : "solid",
    strokeWidth: numberOf(element, "stroke-width", props, 1) || 1,
    opacity: Math.round(Math.min(1, Math.max(0, numberOf(element, "opacity", props, 1))) * 100),
  };
}

// ── Geometry ────────────────────────────────────────────────────────────────

const numbers = (text: string | null | undefined): number[] => (text?.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

const compose = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f,
];

const place = ([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point => [a * x + c * y + e, b * x + d * y + f];

/** Matrix of an element: Mermaid only moves and rotates. */
function matrixOf(element: Element): Matrix {
  let matrix: Matrix = element.parentElement ? matrixOf(element.parentElement) : [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of (element.getAttribute("transform") ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [first = 0, x = 0, y = 0] = numbers(args);
    if (name === "translate") matrix = compose(matrix, [1, 0, 0, 1, first, x]);
    if (name === "rotate") {
      const [sin, cos] = [Math.sin(first * Math.PI / 180), Math.cos(first * Math.PI / 180)];
      matrix = compose(matrix, [cos, sin, -sin, cos, x - x * cos + y * sin, y - x * sin - y * cos]);
    }
  }
  return matrix;
}

const angleOf = ([a, b]: readonly [number, number, ...number[]]): number => Math.atan2(b, a);

function sampled(length: number, at: (t: number) => Point): Point[] {
  const steps = Math.max(4, Math.min(100, Math.ceil(length / SAMPLE_LENGTH)));
  return Array.from({ length: steps }, (_, i) => at((i + 1) / steps));
}

/** Points of a Bézier curve with any number of control points. */
function curvePoints(controls: Point[]): Point[] {
  const length = controls.slice(1).reduce((total, [x, y], i) => total + Math.hypot(x - controls[i][0], y - controls[i][1]), 0);
  return sampled(length, (t) => {
    let points = controls;
    while (points.length > 1) points = points.slice(1).map(([x, y], i): Point => [points[i][0] + (x - points[i][0]) * t, points[i][1] + (y - points[i][1]) * t]);
    return points[0];
  });
}

/** Points of an SVG arc without rotation of its axes, which Mermaid does not use. */
function arcPoints([x1, y1]: Point, rx: number, ry: number, isLarge: boolean, isClockwise: boolean, [x2, y2]: Point): Point[] {
  if (!rx || !ry) return [[x2, y2]];
  // On a circle of radius 1 both ends and the center form an isosceles triangle.
  const [dx, dy] = [(x2 - x1) / rx / 2, (y2 - y1) / ry / 2];
  const half = Math.hypot(dx, dy);
  if (!half) return [];
  const scale = Math.max(1, half);
  const height = Math.sqrt(Math.max(0, 1 - (half / scale) ** 2)) * scale * (isLarge === isClockwise ? 1 : -1);
  const [cx, cy] = [(x1 + x2) / 2 / rx + (dy / half) * height, (y1 + y2) / 2 / ry - (dx / half) * height];
  const from = Math.atan2(y1 / ry - cy, x1 / rx - cx);
  let sweep = Math.atan2(y2 / ry - cy, x2 / rx - cx) - from;
  if (isClockwise && sweep < 0) sweep += 2 * Math.PI;
  if (!isClockwise && sweep > 0) sweep -= 2 * Math.PI;
  return sampled(Math.abs(sweep) * Math.max(rx, ry) * scale, (t) => [
    (cx + Math.cos(from + sweep * t) * scale) * rx,
    (cy + Math.sin(from + sweep * t) * scale) * ry,
  ]);
}

/** Subpaths of absolute path data. `sharp` turns the small rounded corners of edges into real ones. */
function pathPoints(data: string | null | undefined, { sharp = false }: { sharp?: boolean } = {}): Point[][] {
  const subpaths: Point[][] = [];
  let points: Point[] = [];
  for (const [, command, args] of (data ?? "").matchAll(/([a-z])([^a-df-z]*)/gi)) {
    const values = numbers(args);
    const size = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7 }[command];
    if (command === "Z" && points.length) points.push(points[0]);
    if (!size) continue;
    for (let i = 0; i + size <= values.length; i += size) {
      const part = values.slice(i, i + size);
      const last = points.at(-1) ?? [0, 0];
      const end = part.slice(-2) as Point;
      if (command === "M" && i === 0) subpaths.push(points = [end]);
      else if (command === "H") points.push([part[0], last[1]]);
      else if (command === "V") points.push([last[0], part[0]]);
      else if (command === "A" && sharp && part[0] <= SHARP_RADIUS) {
        const before = points.at(-2);
        if (before && Math.abs(before[1] - last[1]) < 0.01) points.push([end[0], last[1]]);
        else if (before && Math.abs(before[0] - last[0]) < 0.01) points.push([last[0], end[1]]);
        points.push(end);
      } else if (command === "A") points.push(...arcPoints(last, part[0], part[1], Boolean(part[3]), Boolean(part[4]), end));
      else if (command === "Q" || command === "C") {
        points.push(...curvePoints([last, ...Array.from({ length: size / 2 }, (_, j) => part.slice(j * 2, j * 2 + 2) as Point)]));
      } else points.push(end);
    }
  }
  return subpaths.filter((subpath) => subpath.length > 1);
}

function outlinesOf(element: Element): Point[][] {
  switch (element.localName) {
    case "line": return [[[own(element, "x1"), own(element, "y1")], [own(element, "x2"), own(element, "y2")]]];
    case "path": return pathPoints(element.getAttribute("d"));
    default: {
      const values = numbers(element.getAttribute("points"));
      const points: Point[] = Array.from({ length: Math.floor(values.length / 2) }, (_, i) => values.slice(i * 2, i * 2 + 2) as Point);
      if (element.localName === "polygon" && points.length) points.push(points[0]);
      return points.length > 1 ? [points] : [];
    }
  }
}

function boxOf(points: Point[]): Box {
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Box of a rectangle or ellipse in its own coordinates, or null for any other shape. */
function ownBox(element: Element): Box | null {
  if (element.localName === "rect") return { x: own(element, "x"), y: own(element, "y"), width: own(element, "width"), height: own(element, "height") };
  if (element.localName !== "circle" && element.localName !== "ellipse") return null;
  const [rx, ry] = element.localName === "circle" ? [own(element, "r"), own(element, "r")] : [own(element, "rx"), own(element, "ry")];
  return { x: own(element, "cx") - rx, y: own(element, "cy") - ry, width: rx * 2, height: ry * 2 };
}

// Excalidraw rotates around the center, so the box is placed by it.
function placeBox({ x, y, width, height }: Box, matrix: Matrix): Box & { angle: number } {
  const [cx, cy] = place(matrix, [x + width / 2, y + height / 2]);
  return { x: cx - width / 2, y: cy - height / 2, width, height, angle: angleOf(matrix) };
}

function lineFrom(points: Point[]): { x: number; y: number; points: Point[] } {
  const [[x, y]] = points;
  return { x, y, points: points.map(([px, py]): Point => [px - x, py - y]) };
}

const roundnessOf = (element: Element): { roundness?: { type: 3 } } => (element.localName === "rect" && own(element, "rx") ? { roundness: { type: 3 } } : {});

// ── Text ────────────────────────────────────────────────────────────────────

function textOf(element: Element, props: Map<string, string>): TextContent {
  const spans = [...element.children].filter(({ localName }) => localName === "tspan");
  const lines: string[] = [];
  for (const span of spans) {
    if (!lines.length || span.hasAttribute("x")) lines.push("");
    lines[lines.length - 1] += span.textContent as string;
  }
  return {
    text: (spans.length ? lines : [element.textContent as string]).map((line) => line.trim()).join("\n"),
    fontSize: numberOf(element, "font-size", props, DEFAULT_FONT_SIZE),
    fontFamily: NUNITO,
    lineHeight: LINE_HEIGHT as ExcalidrawTextElement["lineHeight"],
    strokeColor: colorOf(element, "fill", props, INK),
  };
}

function textSize({ text, fontSize }: { text: string; fontSize: number }): { width: number; height: number } {
  const lines = text.split("\n");
  return { width: Math.max(...lines.map((line) => line.length)) * fontSize * CHAR_WIDTH, height: lines.length * fontSize * LINE_HEIGHT };
}

function textSkeleton(element: Element, props: Map<string, string>): Skeleton | null {
  const content = textOf(element, props);
  if (!content.text) return null;
  const { fontSize } = content;
  const positioned = element.hasAttribute("x") ? element : element.querySelector("tspan") ?? element;
  const isHanging = inherited(element, "dominant-baseline") === "hanging";
  const x = own(positioned, "x");
  const top = own(positioned, "y") + (isHanging ? HANGING_TO_BASELINE : 0) * fontSize - BASELINE * fontSize;
  const matrix = matrixOf(element);
  const angle = angleOf(matrix);
  const textAlign: "left" | "center" | "right" = ({ middle: "center", end: "right" } as Record<string, "center" | "right">)[inherited(element, "text-anchor") as string] ?? "left";
  if (!angle) {
    const [left, y] = place(matrix, [x, top]);
    return { type: "text", ...content, x: left, y, textAlign, angle: 0 };
  }
  const { width, height } = textSize(content);
  const center = x + { left: width / 2, center: 0, right: -width / 2 }[textAlign];
  const [cx, cy] = place(matrix, [center, top + height / 2]);
  return { type: "text", ...content, x: cx, y: cy - height / 2, textAlign: "center", angle };
}

// ── Diagrams ────────────────────────────────────────────────────────────────

function shapeSkeletons(element: Element, props: Map<string, string>): Skeleton[] {
  const style = styleOf(element, props);
  if (!style) return [];
  const matrix = matrixOf(element);
  const box = ownBox(element);
  if (box) {
    const type = element.localName === "rect" ? "rectangle" : "ellipse";
    return box.width && box.height ? [{ type, ...placeBox(box, matrix), ...style, ...roundnessOf(element), roughness: 0 }] : [];
  }
  const isFilled = style.backgroundColor !== TRANSPARENT && element.localName !== "line";
  return outlinesOf(element).map((outline) => {
    const points = outline.map((point) => place(matrix, point));
    const [first, last] = [points[0], points.at(-1) as Point];
    if (isFilled && Math.hypot(first[0] - last[0], first[1] - last[1]) > 0) points.push(first);
    return { type: "line", ...lineFrom(points), ...style, roughness: 0 };
  });
}

function drawnElements(group: Element): Element[] {
  return [...group.children].flatMap((element) => {
    if (GROUPS.has(element.localName)) return drawnElements(element);
    return SHAPES.has(element.localName) || element.localName === "text" ? [element] : [];
  });
}

interface GroupRule {
  only?: string;
  exclude?: string;
  within: string;
  key?: string;
  prefix: string;
}

// Selectors per diagram type: the first rule that fits a drawn element owns its group.
const GROUP_RULES: Record<string, GroupRule[]> = {
  pie: [
    { within: "path.pieCircle, text.slice", key: "data-id", prefix: "pie-slice:" },
    { within: "g.legend", prefix: "pie-legend:" },
  ],
  gitGraph: [
    { within: "g.commit-bullet[data-id], g.commit-labels > g[data-id]", key: "data-id", prefix: "git-commit:" },
    { within: "g.branch-lane[data-id]", exclude: "line", prefix: "git-branch:" },
  ],
  journey: [
    { only: ".face, .eye, .mouth", within: "g.task[data-id]", prefix: "journey-face:" },
    { exclude: ".face, .eye, .mouth, line.task-line", within: "g.task[data-id]", prefix: "journey-task:" },
    { within: "g.journey-section[data-id]", prefix: "journey-section:" },
    { within: "g.legend-entry[data-id]", prefix: "journey-legend:" },
  ],
};

/** Gives a drawn element its group id, or null to leave it loose. */
function grouper(rules: GroupRule[]): (element: Element) => string | null {
  const owned = new Map<GroupRule, Map<Element, string>>();
  let serial = 0;
  return (element) => {
    for (const rule of rules) {
      if (rule.only && !element.matches(rule.only)) continue;
      if (rule.exclude && element.matches(rule.exclude)) continue;
      const container = element.closest(rule.within);
      if (!container) continue;
      if (rule.key) {
        const key = container.getAttribute(rule.key);
        if (key) return `${rule.prefix}${key}`;
        continue;
      }
      const byContainer = owned.get(rule) ?? new Map<Element, string>();
      owned.set(rule, byContainer);
      const existing = byContainer.get(container);
      if (existing) return existing;
      const id = `${rule.prefix}${serial++}`;
      byContainer.set(container, id);
      return id;
    }
    return null;
  };
}

function looseShapes(root: Element, props: Map<string, string>, rules: GroupRule[] = []): Skeleton[] {
  const groupOf = grouper(rules);
  const [first] = root.children;
  return drawnElements(root)
    // The first rectangle is the background of the page.
    .filter((element) => element !== first || element.localName !== "rect")
    .flatMap((element) => {
      const skeletons = element.localName === "text"
        ? [textSkeleton(element, props)].filter((skeleton): skeleton is Skeleton => skeleton !== null)
        : shapeSkeletons(element, props);
      const group = groupOf(element);
      return group ? skeletons.map((skeleton) => ({ ...skeleton, groupIds: [group] })) : skeletons;
    });
}

function isRhombus(points: Point[]): boolean {
  const { x, y, width, height } = boxOf(points);
  if (!width || !height) return false;
  return points.every(([px, py]) => Math.abs(Math.abs((px - x) / width - 0.5) + Math.abs((py - y) / height - 0.5) - 0.5) < 0.05);
}

/** The box, larger from its center when the text would not fit in it. */
function fitLabel(box: Box & { angle?: number }, type: "rectangle" | "ellipse" | "diamond", label: TextContent | null): Box & { angle?: number } {
  if (!label) return box;
  const size = textSize(label);
  const needed = (length: number): number => (length + 2 * LABEL_PADDING) * LABEL_SCALE[type];
  let [width, height] = [Math.max(box.width, needed(size.width)), Math.max(box.height, needed(size.height))];
  if (box.width === box.height) width = height = Math.max(width, height);
  return { ...box, x: box.x - (width - box.width) / 2, y: box.y - (height - box.height) / 2, width, height };
}

/** Box of a node or subgraph with its text inside. Its extra inner lines are left out. */
function container(group: Element, id: string, props: Map<string, string>, verticalAlign: "top" | "middle"): ContainerSkeleton | null {
  const drawn = drawnElements(group);
  const shape = drawn.find(({ localName }) => localName !== "text");
  if (!shape) return null;
  const matrix = matrixOf(shape);
  const outline = ownBox(shape) ? null : outlinesOf(shape).flat();
  if (outline && !outline.length) return null;
  const type = shape.localName === "circle" || shape.localName === "ellipse" ? "ellipse" : outline && isRhombus(outline) ? "diamond" : "rectangle";
  const texts = drawn.filter(({ localName }) => localName === "text").map((element) => textOf(element, props)).filter(({ text }) => text);
  const label = texts.length ? { ...texts[0], text: texts.map(({ text }) => text).join("\n"), verticalAlign } : null;
  return {
    type,
    id,
    ...fitLabel(placeBox(ownBox(shape) ?? boxOf(outline as Point[]), matrix), type, label),
    ...(styleOf(shape, props) ?? { strokeColor: TRANSPARENT, backgroundColor: TRANSPARENT }),
    ...roundnessOf(shape),
    ...(label ? { label } : {}),
  };
}

const distance = ([x1, y1]: Point, [x2, y2]: Point): number => Math.hypot(x2 - x1, y2 - y1);

const boxDistance = ([x, y]: Point, { x: left, y: top, width, height }: Box): number =>
  Math.hypot(Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));

/** Kind of arrowhead that a marker draws and the point where it ends. */
function arrowheadOf(marker: Element, from: Point): Arrowhead | null {
  if (marker.localName === "circle") {
    const [center, radius] = [[own(marker, "cx"), own(marker, "cy")] as Point, own(marker, "r")];
    const length = distance(center, from) || 1;
    return { center, kind: "circle", tip: center.map((value, axis) => value + ((value - from[axis]) / length) * radius) as Point };
  }
  const points = outlinesOf(marker).flat();
  if (!points.length) return null;
  const { x, y, width, height } = boxOf(points);
  const center: Point = [x + width / 2, y + height / 2];
  if (!/z\s*$/i.test(marker.getAttribute("d") ?? "z")) return { center, kind: "bar", tip: null };
  return { center, kind: "triangle", tip: points.reduce((far, point) => (distance(point, from) > distance(far, from) ? point : far)) };
}

/** Without repeated points or the ones in the middle of a straight stretch. */
function simplified(points: Point[]): Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    if (kept.length && distance(kept.at(-1) as Point, point) < 0.01) continue;
    const [a, b] = kept.slice(-2);
    if (b && Math.abs((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])) < 0.01 * distance(a, point)) kept.pop();
    kept.push(point);
  }
  return kept;
}

/** The end of an arrow moved back along its last segment until it is outside the box. */
function outside(point: Point, from: Point, box: Box | null | undefined): Point {
  const inside = box && point[0] > box.x && point[0] < box.x + box.width && point[1] > box.y && point[1] < box.y + box.height;
  if (!inside) return point;
  const isHorizontal = Math.abs(point[0] - from[0]) >= Math.abs(point[1] - from[1]);
  if (isHorizontal) return [from[0] < point[0] ? Math.max(from[0], box.x) : Math.min(from[0], box.x + box.width), point[1]];
  return [point[0], from[1] < point[1] ? Math.max(from[1], box.y) : Math.min(from[1], box.y + box.height)];
}

function arrow(edge: Element, ends: (ContainerSkeleton | undefined)[], label: TextContent | null | undefined, props: Map<string, string>): Skeleton | null {
  const lines = drawnElements(edge);
  const path = lines.find((element) => !element.classList.contains("marker"));
  let points = path ? pathPoints(path.getAttribute("d"), { sharp: true })[0] : null;
  if (!points) return null;
  const heads: { start: Arrowhead["kind"] | null; end: Arrowhead["kind"] | null } = { start: null, end: null };
  for (const marker of lines.filter((element) => element !== path)) {
    const isStart = (head: Arrowhead): boolean => distance(head.center, (points as Point[])[0]) < distance(head.center, (points as Point[]).at(-1) as Point);
    let head = arrowheadOf(marker, points.at(-2) as Point);
    if (head && isStart(head)) head = arrowheadOf(marker, points[1]);
    if (!head) continue;
    const side = isStart(head) ? "start" : "end";
    heads[side] = head.kind;
    if (head.tip) points = side === "start" ? [head.tip, ...points.slice(1)] : [...points.slice(0, -1), head.tip];
  }
  const matrix = matrixOf(path as Element);
  points = simplified(points.map((point) => place(matrix, point)));
  if (points.length < 2) return null;
  points[0] = outside(points[0], points[1], ends[0]);
  points[points.length - 1] = outside(points.at(-1) as Point, points.at(-2) as Point, ends[1]);
  return {
    type: "arrow",
    ...lineFrom(points),
    ...styleOf(path as Element, props),
    backgroundColor: TRANSPARENT,
    strokeWidth: edge.classList.contains("edge-thickness-thick") ? 4 : 2,
    startArrowhead: heads.start,
    endArrowhead: heads.end,
    ...(ends[0] ? { start: { id: ends[0].id } } : {}),
    ...(ends[1] ? { end: { id: ends[1].id } } : {}),
    ...(label ? { label } : {}),
  };
}

function flowchart(root: Element, props: Map<string, string>): Skeleton[] {
  const boxes = (selector: string, prefix: string, verticalAlign: "top" | "middle"): ContainerSkeleton[] => [...root.querySelectorAll(selector)].flatMap((group) =>
    container(group, `${prefix}${group.getAttribute("data-id")}`, props, verticalAlign) ?? []);
  const containers = [...boxes("g.cluster", "s:", "top"), ...boxes("g.node", "n:", "middle")];
  const byId = new Map(containers.map((container): [string, ContainerSkeleton] => [container.id, container]));
  const labels = new Map([...root.querySelectorAll("g.edgeLabel")].flatMap((group): [string | null, TextContent][] => {
    const text = group.querySelector("text");
    const label = text && textOf(text, props);
    return label?.text ? [[group.getAttribute("data-id"), label]] : [];
  }));
  const arrows = [...root.querySelectorAll("g.edge")].flatMap((edge): Skeleton | Skeleton[] => {
    const ends = (edge.getAttribute("data-ast") ?? "").replace(/^e:/, "").split(">")
      .map((name) => byId.get(`n:${name}`) ?? byId.get(`s:${name}`));
    return arrow(edge, ends, labels.get(edge.getAttribute("data-id")), props) ?? [];
  });
  return [...containers, ...arrows.map((item, i) => ({ ...item, id: `e:${i}` }))];
}

function mindmap(root: Element, props: Map<string, string>): Skeleton[] {
  const nodes = [...root.querySelectorAll("g.mindmap-node")].flatMap((element, index) => {
    const skeleton = container(element, element.getAttribute("data-id") ?? `n:${index}`, props, "middle");
    return skeleton ? [skeleton] : [];
  });
  const byId = new Map(nodes.map((skeleton): [string, ContainerSkeleton] => [skeleton.id, skeleton]));
  const arrows = [...root.querySelectorAll("g.mindmap-edges path")].flatMap((path, index): Skeleton[] => {
    const child = byId.get((path.getAttribute("data-id") ?? "").replace(/^edge:/, ""));
    const [outline] = pathPoints(path.getAttribute("d"));
    const style = styleOf(path, props);
    if (!child || !outline || !style) return [];
    const matrix = matrixOf(path);
    const start = place(matrix, outline[0]);
    const end = place(matrix, outline.at(-1) as Point);
    // The edge starts on its parent's box; the child is named by its data-id.
    const parent = nodes
      .filter((skeleton) => skeleton !== child)
      .reduce<ContainerSkeleton | null>((nearest, node) => (
        !nearest || boxDistance(start, node) < boxDistance(start, nearest) ? node : nearest
      ), null);
    return [{
      type: "arrow",
      id: path.getAttribute("data-id") ?? `e:${index}`,
      ...lineFrom([start, end]),
      ...style,
      backgroundColor: TRANSPARENT,
      startArrowhead: null,
      endArrowhead: null,
      ...(parent ? { start: { id: parent.id } } : {}),
      end: { id: child.id },
    }];
  });
  return [...arrows, ...nodes];
}

/** Skeletons of the diagram. Throws when the SVG cannot be read or draws nothing. */
export function mermaidSkeletons(svg: string): Skeleton[] {
  const document = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = document.querySelector("svg");
  if (!root || document.querySelector("parsererror")) throw new Error("the diagram is not a readable SVG");
  const props = customProperties(root);
  const kind = root.getAttribute("aria-roledescription") ?? "";
  const skeletons = kind === "flowchart" ? flowchart(root, props)
    : kind === "mindmap" ? mindmap(root, props)
    : looseShapes(root, props, GROUP_RULES[kind] ?? []);
  if (!skeletons.length) throw new Error("the diagram draws nothing");
  return skeletons;
}
