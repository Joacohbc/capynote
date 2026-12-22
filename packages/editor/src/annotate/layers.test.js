import { describe, expect, it } from "vitest";
import { createAnnotationHistory, drawLayers, editableLayers, extendStroke, layerAt, layerBounds, moveLayer, nextNumber, originalFile, shapeFromDrag } from "@/annotate/layers.ts";

const style = { color: "#ff0000", width: 4 };
const arrow = { type: "arrow", x1: 0, y1: 0, x2: 100, y2: 0, ...style };
const rect = { type: "rect", x: 10, y: 10, w: 50, h: 40, ...style };
const pen = { type: "pen", points: [0, 0, 20, 0, 20, 20], ...style };
const text = { type: "text", x: 10, y: 10, text: "hola\nque tal", size: 10, color: "#ff0000" };
const number = { type: "number", x: 30, y: 40, n: 7, radius: 10, color: "#ff0000" };
const measuring = { measureText: (line) => ({ width: line.length * 5 }) };

describe("editableLayers", () => {
  it("accepts known layers and keeps their unknown fields", () => {
    expect(editableLayers(undefined)).toEqual([]);
    const layers = [arrow, { ...rect, future: { keep: true } }, pen, text, number];
    expect(editableLayers({ version: 1, layers })).toBe(layers);
  });

  it.each([
    ["a newer version", { version: 2, layers: [arrow] }],
    ["an unknown kind", { version: 1, layers: [arrow, { type: "blur" }] }],
    ["an inherited kind", { version: 1, layers: [{ type: "constructor", ...style }] }],
    ["a non-object layer", { version: 1, layers: ["base", null] }],
    ["a missing list", { version: 1 }],
    ["a non-finite coordinate", { version: 1, layers: [{ ...arrow, x1: "0" }] }],
    ["a huge coordinate", { version: 1, layers: [{ ...rect, w: 1e9 }] }],
    ["a CSS value as color", { version: 1, layers: [{ ...rect, color: "url(x)" }] }],
    ["an invalid width", { version: 1, layers: [{ ...rect, width: 0 }] }],
    ["an odd point list", { version: 1, layers: [{ ...pen, points: [1, 2, 3] }] }],
    ["an empty stroke", { version: 1, layers: [{ ...pen, points: [] }] }],
    ["a non-numeric point", { version: 1, layers: [{ ...pen, points: [1, null] }] }],
    ["too many points", { version: 1, layers: [{ ...pen, points: Array(1_000_002).fill(1) }] }],
    ["a point list of another type", { version: 1, layers: [{ ...pen, points: { length: 4 } }] }],
    ["text that is not a string", { version: 1, layers: [{ ...text, text: {} }] }],
    ["text without a size", { version: 1, layers: [{ ...text, size: "10px" }] }],
    ["too much text", { version: 1, layers: [{ ...text, text: "x".repeat(2001) }] }],
    ["a number that is not whole", { version: 1, layers: [{ ...number, n: 1.5 }] }],
    ["a number without a size", { version: 1, layers: [{ ...number, radius: undefined }] }],
    ["too many layers", { version: 1, layers: Array(5001).fill(rect) }],
  ])("refuses %s", (_name, annotation) => {
    expect(editableLayers(annotation)).toBeNull();
  });
});

it("finds the original among the associated files", () => {
  const file = { assetName: "o.png", role: "original" };
  expect(originalFile([{ assetName: "x" }, file])).toBe(file);
  expect(originalFile(undefined)).toBeNull();
});

it("builds shapes from drags in any direction and ignores clicks", () => {
  expect(shapeFromDrag("arrow", { x: 9.6, y: 1 }, { x: 0, y: 30 }, style)).toEqual({ type: "arrow", x1: 10, y1: 1, x2: 0, y2: 30, ...style });
  expect(shapeFromDrag("rect", { x: 50, y: 40 }, { x: 10, y: 5 }, style)).toEqual({ type: "rect", x: 10, y: 5, w: 40, h: 35, ...style });
  expect(shapeFromDrag("rect", { x: 5, y: 5 }, { x: 6, y: 6 }, style)).toBeNull();
});

it("hits the topmost stroke but not the inside of a rectangle", () => {
  expect(layerAt(measuring, [arrow, rect], { x: 50, y: 3 }, 2)).toBe(0);
  expect(layerAt(measuring, [arrow, rect], { x: 10, y: 30 }, 2)).toBe(1);
  expect(layerAt(measuring, [rect, rect], { x: 10, y: 30 }, 2)).toBe(1);
  expect(layerAt(measuring, [arrow, rect], { x: 35, y: 30 }, 2)).toBe(-1);
});

it("hits pen strokes, single dots and the box of a text", () => {
  expect(layerAt(measuring, [pen], { x: 20, y: 10 }, 2)).toBe(0);
  expect(layerAt(measuring, [pen], { x: 8, y: 12 }, 2)).toBe(-1);
  expect(layerAt(measuring, [{ ...pen, points: [5, 5] }], { x: 6, y: 6 }, 0)).toBe(0);
  expect(layerAt(measuring, [text], { x: 40, y: 30 }, 0)).toBe(0);
  expect(layerAt(measuring, [text], { x: 60, y: 30 }, 0)).toBe(-1);
});

it("moves every kind of layer together with its bounds", () => {
  for (const layer of [arrow, rect, pen, text, number]) {
    const before = layerBounds(measuring, layer);
    const after = layerBounds(measuring, moveLayer(layer, -3, 5));
    expect(after).toEqual({ left: before.left - 3, top: before.top + 5, right: before.right - 3, bottom: before.bottom + 5 });
  }
});

it("samples pen strokes by distance", () => {
  const points = [];
  for (const x of [1.04, 1.5, 3.26]) extendStroke(points, { x, y: 2 }, 1);
  expect(points).toEqual([1, 2, 3.3, 2]);
});

it("draws the arrow tip at its end and each layer with its own style", () => {
  const calls = [];
  const context = new Proxy({}, {
    get: (_target, name) => (...args) => calls.push([name, ...args]),
    set: (_target, name, value) => calls.push([name, value]),
  });
  drawLayers(context, [arrow, { ...rect, color: "#00ff00" }]);
  expect(calls).toContainEqual(["moveTo", 100, 0]);
  expect(calls).toContainEqual(["strokeRect", 10, 10, 50, 40]);
  expect(calls.filter(([name]) => name === "strokeStyle")).toEqual([["strokeStyle", "#ff0000"], ["strokeStyle", "#00ff00"]]);
  expect(calls.filter(([name]) => name === "save")).toHaveLength(2);
});

it("draws each line of a text on its own baseline and a dot for a single point", () => {
  const calls = [];
  const context = new Proxy({}, {
    get: (_target, name) => (name === "measureText" ? measuring.measureText : (...args) => calls.push([name, ...args])),
    set: () => true,
  });
  drawLayers(context, [text, { ...pen, points: [5, 6] }]);
  expect(calls.filter(([name]) => name === "fillText")).toEqual([["fillText", "hola", 10, 19], ["fillText", "que tal", 10, 31]]);
  expect(calls).toContainEqual(["lineTo", 5, 6]);
});

it("undoes, redoes, drops the redo branch and knows when nothing changed", () => {
  const initial = [arrow];
  const history = createAnnotationHistory(initial);
  history.push([arrow, rect]);
  expect(history.dirty).toBe(true);
  history.undo();
  expect([history.state, history.dirty, history.canUndo, history.canRedo]).toEqual([initial, false, false, true]);
  history.redo();
  expect(history.state).toHaveLength(2);
  history.undo();
  history.push([]);
  expect(history.canRedo).toBe(false);
  history.undo();
  history.undo();
  expect(history.state).toBe(initial);
});

it("counts from the highest number, so an erased last one is given again", () => {
  expect(nextNumber([])).toBe(1);
  expect(nextNumber([arrow, { ...number, n: 1 }, { ...number, n: 4 }, { ...number, n: 2 }])).toBe(5);
});

it("hits the whole circle of a number and draws its digits in a color that stands out", () => {
  expect(layerAt(measuring, [number], { x: 38, y: 40 }, 0)).toBe(0);
  expect(layerAt(measuring, [number], { x: 38, y: 48 }, 0)).toBe(-1);
  const calls = [];
  const context = new Proxy({}, {
    get: (_target, name) => (name === "measureText" ? measuring.measureText : (...args) => calls.push([name, ...args])),
    set: (_target, name, value) => calls.push([name, value]),
  });
  drawLayers(context, [number, { ...number, color: "#ffffff" }]);
  expect(calls.filter(([name]) => name === "fillText").map(([, value]) => value)).toEqual(["7", "7"]);
  expect(calls.filter(([name]) => name === "fillStyle").map(([, value]) => value)).toEqual(["#ff0000", "#ffffff", "#ffffff", "#000000"]);
});
