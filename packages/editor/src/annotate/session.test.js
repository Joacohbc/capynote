// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { annotatedImage, openAnnotation } from "@/annotate/session.js";
import { initCore } from "@/core.js";
import { hydrateDocJson, listImageChips, makeImageChip, serializeDocJson } from "@/doc.js";
import { collectPayloadAssets } from "@/payload.js";

const layer = { type: "rect", x: 1, y: 1, w: 9, h: 9, color: "#ff0000", width: 2 };
const plain = { staged: "s1", name: "foto.jpg", size: 3, imageWidth: 40, imageHeight: 30, files: [], extra: { future: 1 } };

beforeAll(() => initCore(readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/capynote_core_wasm_bg.wasm"))));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function load() { queueMicrotask(() => this.onload()); });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(new Proxy({}, { get: () => () => {}, set: () => true }));
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((resolve, type) => resolve(new Blob(["flat!"], { type })));
});
afterEach(() => vi.restoreAllMocks());

function env({ accept = true } = {}) {
  const staged = [];
  return {
    staged,
    confirmFiles: vi.fn(async () => accept),
    stageFile: async ({ name, blob }) => {
      staged.push(name);
      return { stagedName: `new-${staged.length}`, sizeBytes: blob.size };
    },
  };
}
const open = (item) => openAnnotation(item, async () => new Uint8Array([1, 2, 3]));

describe("annotated chips", () => {
  it("flattens to PNG and keeps the original, the layers and unknown fields", async () => {
    const tools = env();
    const image = await annotatedImage(await open(plain), { layers: [layer], edits: [] }, tools);
    expect(tools.confirmFiles).toHaveBeenCalledWith([{ name: "foto.png", bytes: 5 }]);
    expect(image).toEqual({
      stagedName: "new-1", assetName: "foto.png", sizeBytes: 5, width: 40, height: 30,
      files: [{ archivePath: "assets/foto.jpg", assetName: "foto.jpg", stagedName: "new-2", stagedSize: 3, role: "original" }],
      extra: { future: 1, annotation: { version: 1, layers: [layer] } },
    });
  });

  it("edits an annotated chip from its original and restores it when no layer is left", async () => {
    const original = { assetName: "foto.jpg", stagedName: "o", stagedSize: 3, role: "original" };
    const other = { assetName: "otro.bin", stagedName: "x" };
    const item = { ...plain, staged: "flat", name: "foto.png", files: [other, original], extra: { future: 1, annotation: { version: 1, layers: [layer], keep: true } } };
    const session = await open(item);
    expect(session.layers).toEqual([layer]);
    const tools = env();
    const edited = await annotatedImage(session, { layers: [layer, layer], edits: [] }, tools);
    expect(tools.staged).toEqual(["foto.png"]);
    expect(edited.files).toEqual([other, original]);
    expect(edited.extra.annotation).toEqual({ version: 1, layers: [layer, layer], keep: true });
    expect(await annotatedImage(session, { layers: [], edits: [] }, env())).toEqual({
      stagedName: "o", assetName: "foto.jpg", sizeBytes: 3, width: 40, height: 30, files: [other], extra: { future: 1 },
    });
  });

  it("replaces the original when it was pixelated or cropped, also without layers", async () => {
    const crop = { type: "crop", x: 2, y: 3, w: 20, h: 10 };
    const tools = env();
    const plainCrop = await annotatedImage(await open(plain), { layers: [], edits: [crop] }, tools);
    expect(plainCrop).toEqual({ stagedName: "new-1", assetName: "foto.jpg", sizeBytes: 5, width: 20, height: 10, files: [], extra: { future: 1 } });

    const original = { assetName: "foto.jpg", stagedName: "secret", stagedSize: 3, role: "original", keep: 1 };
    const item = { ...plain, staged: "flat", name: "foto.png", files: [original], extra: { annotation: { version: 1, layers: [layer] } } };
    const edited = await annotatedImage(await open(item), { layers: [layer], edits: [crop] }, env());
    expect(edited.files).toEqual([{ archivePath: "assets/foto.jpg", assetName: "foto.jpg", stagedName: "new-2", stagedSize: 5, role: "original", keep: 1 }]);
    expect(JSON.stringify(edited)).not.toMatch(/secret|"flat"/);
  });

  it("changes nothing when the size warning is declined", async () => {
    const tools = env({ accept: false });
    expect(await annotatedImage(await open(plain), { layers: [layer], edits: [] }, tools)).toBeNull();
    expect(tools.staged).toEqual([]);
  });

  it("refuses chips whose source it cannot edit completely", async () => {
    const annotation = { version: 1, layers: [layer] };
    expect(await open({ ...plain, extra: { annotation: { version: 2, layers: [] } } })).toBeNull();
    expect(await open({ ...plain, extra: { annotation } })).toBeNull();
    expect(await open({ ...plain, extra: { annotation }, files: [{ role: "original", assetName: "lost.png" }] })).toBeNull();
    expect(await open({ ...plain, files: [{ assetName: "diagrama.excalidraw", stagedName: "d" }] })).toBeNull();
  });

  // hydrate and serialize know nothing about annotations, so this is also what an older version does.
  it("survives saving and reopening next to an unannotated copy of the same image", async () => {
    const chip = makeImageChip({ assetName: "foto.png", stagedName: "s1", sizeBytes: 3 });
    const annotated = makeImageChip(await annotatedImage(await open({ ...plain, name: "foto.png" }), { layers: [layer], edits: [] }, env()));
    const doc = { title: "n", blocks: [{ id: "b", type: "paragraph", children: [chip, annotated] }] };
    const lookup = new Map(collectPayloadAssets(doc).map(({ exportName }) => [`assets/${exportName}`, { stagedName: `load-${exportName}`, assetName: exportName, sizeBytes: exportName === "02-foto.png" ? 5 : 3 }]));
    expect(lookup.size).toBe(3);
    const json = serializeDocJson(doc);
    const reopened = hydrateDocJson(json, lookup);
    const second = listImageChips(reopened.blocks)[1].image;
    expect(second.extra.annotation).toEqual({ version: 1, layers: [layer] });
    expect(second.files).toMatchObject([{ role: "original", assetName: "foto.png", stagedName: expect.stringContaining("load-") }]);
    expect(serializeDocJson(reopened)).toBe(json);
  });
});
