// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { areaFromDrag, blockSize, cropLayers, editedBase } from "@/annotate/edits.js";

afterEach(() => vi.restoreAllMocks());

const size = { width: 100, height: 80 };

it("turns a drag in any direction into whole pixels that cover it, inside the image", () => {
  expect(areaFromDrag({ x: 50.6, y: 40.2 }, { x: 10.4, y: 5.9 }, size)).toEqual({ x: 10, y: 5, w: 41, h: 36 });
  expect(areaFromDrag({ x: 90, y: 70 }, { x: 100, y: 80 }, size)).toEqual({ x: 90, y: 70, w: 10, h: 10 });
  expect(areaFromDrag({ x: 10, y: 10 }, { x: 40, y: 12 }, size)).toBeNull();
});

it("keeps at most three rows of blocks in a line of text and never small blocks", () => {
  expect(blockSize({ w: 400, h: 60 }, 1)).toBe(20);
  expect(blockSize({ w: 10, h: 10 }, 1)).toBe(8);
  expect(blockSize({ w: 100, h: 30 }, 3)).toBe(24);
});

it("clears the pixelated area before drawing its blocks and shrinks to the crop", () => {
  const calls = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function context() {
    const canvas = this;
    return new Proxy({}, { get: (_t, name) => (...args) => calls.push([name, canvas.width, ...args.slice(1)]), set: () => true });
  });
  const image = document.createElement("img");
  expect(editedBase({ image, ...size }, [])).toEqual({ image, ...size });
  const base = editedBase({ image, ...size }, [
    { type: "pixelate", x: 10, y: 10, w: 40, h: 20, block: 10 },
    { type: "crop", x: 5, y: 5, w: 50, h: 30 },
  ]);
  expect([base.width, base.height]).toEqual([50, 30]);
  expect(calls).toEqual([
    ["drawImage", 100, 0, 0, 100, 80],
    ["drawImage", 4, 10, 10, 40, 20, 0, 0, 4, 2],
    ["clearRect", 100, 10, 40, 20],
    ["drawImage", 100, 0, 0, 4, 2, 10, 10, 40, 20],
    ["drawImage", 50, 5, 5, 50, 30, 0, 0, 50, 30],
  ]);
});

it("moves layers with the crop and drops the ones left outside", () => {
  const style = { color: "#ff0000", width: 2 };
  const inside = { type: "rect", x: 20, y: 20, w: 10, h: 10, ...style };
  const crossing = { type: "arrow", x1: 0, y1: 0, x2: 30, y2: 30, ...style };
  const outside = { type: "pen", points: [80, 70, 90, 75], ...style };
  expect(cropLayers(null, [inside, crossing, outside], { x: 10, y: 10, w: 40, h: 40 })).toEqual([
    { ...inside, x: 10, y: 10 },
    { ...crossing, x1: -10, y1: -10, x2: 20, y2: 20 },
  ]);
});
