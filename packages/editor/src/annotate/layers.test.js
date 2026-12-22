import { describe, expect, it } from "vitest";
import { createLayerHistory, drawLayers, editableLayers, layerAt, originalFile, shapeFromDrag } from "@/annotate/layers.js";

const style = { color: "#ff0000", width: 4 };
const arrow = { type: "arrow", x1: 0, y1: 0, x2: 100, y2: 0, ...style };
const rect = { type: "rect", x: 10, y: 10, w: 50, h: 40, ...style };

describe("editableLayers", () => {
  it("accepts known layers and keeps their unknown fields", () => {
    expect(editableLayers(undefined)).toEqual([]);
    const layers = [arrow, { ...rect, future: { keep: true } }];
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
  expect(layerAt([arrow, rect], { x: 50, y: 3 }, 2)).toBe(0);
  expect(layerAt([arrow, rect], { x: 10, y: 30 }, 2)).toBe(1);
  expect(layerAt([rect, rect], { x: 10, y: 30 }, 2)).toBe(1);
  expect(layerAt([arrow, rect], { x: 35, y: 30 }, 2)).toBe(-1);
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

it("undoes, redoes, drops the redo branch and knows when nothing changed", () => {
  const initial = [arrow];
  const history = createLayerHistory(initial);
  history.push([arrow, rect]);
  expect(history.dirty).toBe(true);
  history.undo();
  expect([history.layers, history.dirty, history.canUndo, history.canRedo]).toEqual([initial, false, false, true]);
  history.redo();
  expect(history.layers).toHaveLength(2);
  history.undo();
  history.push([]);
  expect(history.canRedo).toBe(false);
  history.undo();
  history.undo();
  expect(history.layers).toBe(initial);
});
