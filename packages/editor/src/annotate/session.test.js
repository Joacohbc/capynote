// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { annotatedImage, openAnnotation } from "@/annotate/session.ts";
import { initCore } from "@/core.ts";
import { listImageChips } from "@/document/blocks.ts";
import { hydrateDocJson, serializeDocJson } from "@/document/docJson.ts";
import { makeImageChip } from "@/document/runs.ts";
import { collectPayloadAssets } from "@/document/payload.ts";

const layer = { type: "rect", x: 1, y: 1, w: 9, h: 9, color: "#ff0000", width: 2 };
const plain = { staged: "s1", name: "foto.jpg", size: 3, imageWidth: 40, imageHeight: 30, files: [], extra: { future: 1 } };

beforeAll(() => initCore(readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"))));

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
      stagedName: "new-1", assetName: "foto.jpg", sizeBytes: 3, width: 40, height: 30, files: [other], extra: { future: 1 },
    });
  });

  it("replaces the original for good when asked to, also without layers", async () => {
    const crop = { type: "crop", x: 2, y: 3, w: 20, h: 10 };
    const tools = env();
    const plainCrop = await annotatedImage(await open(plain), { layers: [], edits: [crop], discardOriginal: true }, tools);
    expect(plainCrop).toEqual({ stagedName: "new-1", assetName: "foto.jpg", sizeBytes: 5, width: 20, height: 10, files: [], extra: { future: 1 } });

    const original = { assetName: "foto.jpg", stagedName: "secret", stagedSize: 3, role: "original", keep: 1 };
    const item = { ...plain, staged: "flat", name: "foto.png", files: [original], extra: { annotation: { version: 1, layers: [layer] } } };
    const edited = await annotatedImage(await open(item), { layers: [layer], edits: [crop], discardOriginal: true }, env());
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
    expect(await open({ ...plain, extra: { annotation: { version: 3, layers: [], edits: [] } } })).toBeNull();
    expect(await open({ ...plain, extra: { annotation } })).toBeNull();
    expect(await open({ ...plain, extra: { annotation }, files: [{ role: "original", assetName: "lost.png" }] })).toBeNull();
    expect(await open({ ...plain, files: [{ assetName: "diagrama.excalidraw", stagedName: "d" }] })).toBeNull();
  });

  describe("edits that can be undone later", () => {
    const crop = { type: "crop", x: 2, y: 3, w: 20, h: 10 };
    const cropped = { version: 2, width: 40, height: 30, layers: [], edits: [crop] };
    const original = { assetName: "foto.jpg", stagedName: "o", stagedSize: 3, role: "original", keep: 1 };
    const saved = { ...plain, staged: "cut", name: "foto.jpg", size: 5, imageWidth: 20, imageHeight: 10, files: [original], extra: { future: 1, annotation: { ...cropped, keep: true } } };

    it("keeps the untouched original and the edits, without layers", async () => {
      const tools = env();
      expect(await annotatedImage(await open(plain), { layers: [], edits: [crop] }, tools)).toEqual({
        stagedName: "new-1", assetName: "foto.jpg", sizeBytes: 5, width: 20, height: 10,
        files: [{ archivePath: "assets/foto.jpg", assetName: "foto.jpg", stagedName: "new-2", stagedSize: 3, role: "original" }],
        extra: { future: 1, annotation: cropped },
      });
      expect(tools.confirmFiles).toHaveBeenCalledWith([{ name: "foto.jpg", bytes: 5 }]);
    });

    it("stores one image with the edits and the layers", async () => {
      const tools = env();
      const image = await annotatedImage(await open(plain), { layers: [layer], edits: [crop] }, tools);
      expect(tools.staged).toEqual(["foto.png", "foto.jpg"]);
      expect(image).toMatchObject({ assetName: "foto.png", width: 20, height: 10, files: [{ stagedSize: 3 }] });
      expect(image.extra.annotation).toEqual({ ...cropped, layers: [layer] });
    });

    it("reopens from the original, in its own size, and keeps it on the next change", async () => {
      const read = vi.fn(async () => new Uint8Array([1, 2, 3]));
      const session = await openAnnotation(saved, read);
      expect(read).toHaveBeenCalledWith("o");
      expect(session).toMatchObject({ layers: [], edits: [crop], width: 40, height: 30 });
      const next = await annotatedImage(session, { layers: [layer], edits: [crop, { ...crop, x: 0, y: 0, w: 5, h: 5 }] }, env());
      expect(next).toMatchObject({ width: 5, height: 5, files: [original] });
      expect(next.extra.annotation).toMatchObject({ version: 2, keep: true, width: 40, height: 30 });
      expect(next.extra.annotation.edits).toHaveLength(2);
    });

    it("goes back to the original or to layers alone", async () => {
      expect(await annotatedImage(await open(saved), { layers: [], edits: [] }, env())).toEqual({
        stagedName: "new-1", assetName: "foto.jpg", sizeBytes: 3, width: 40, height: 30, files: [], extra: { future: 1 },
      });
      const layered = await annotatedImage(await open(saved), { layers: [layer], edits: [] }, env());
      expect(layered.extra.annotation).toEqual({ version: 1, layers: [layer], keep: true });
    });

    it("leaves no trace of the original when it is discarded later", async () => {
      const bare = await annotatedImage(await open(saved), { layers: [], edits: [crop], discardOriginal: true }, env());
      expect(bare).toEqual({ stagedName: "new-1", assetName: "foto.jpg", sizeBytes: 5, width: 20, height: 10, files: [], extra: { future: 1 } });
      const layered = await annotatedImage(await open(saved), { layers: [layer], edits: [crop], discardOriginal: true }, env());
      expect(layered.extra.annotation).toEqual({ version: 1, layers: [layer], keep: true });
      expect(layered.files).toMatchObject([{ stagedName: "new-2", stagedSize: 5, keep: 1 }]);
    });

    it("refuses edits it cannot repeat", async () => {
      const broken = { ...cropped, edits: [{ ...crop, x: 39 }] };
      expect(await open({ ...saved, extra: { annotation: broken } })).toBeNull();
      expect(await open({ ...saved, files: [] })).toBeNull();
      const decodedAs = (width, height) => {
        vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(width);
        vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(height);
      };
      decodedAs(40, 30);
      expect(await open(saved)).not.toBeNull();
      decodedAs(4, 3);
      expect(await open(saved)).toBeNull();
    });
  });

  const reopenDoc = (doc) => {
    const lookup = new Map(collectPayloadAssets(doc).map(({ exportName }) => [`assets/${exportName}`, { stagedName: `load-${exportName}`, assetName: exportName, sizeBytes: 5 }]));
    const json = serializeDocJson(doc);
    const reopened = hydrateDocJson(json, lookup);
    return { json, reopened, images: listImageChips(reopened.blocks).map(({ image }) => image) };
  };
  const crop = { type: "crop", x: 2, y: 3, w: 20, h: 10 };

  it.each([["without layers", []], ["with layers", [layer]]])("keeps an edited image %s through a reader that does not know it", async (_name, layers) => {
    const edited = makeImageChip(await annotatedImage(await open(plain), { layers, edits: [crop] }, env()));
    const { json, reopened, images } = reopenDoc({ title: "n", blocks: [{ id: "b", type: "paragraph", children: [edited] }] });
    expect(images[0].extra.annotation).toEqual({ version: 2, width: 40, height: 30, layers, edits: [crop] });
    expect(images[0].files).toMatchObject([{ role: "original", assetName: "foto.jpg", stagedName: expect.stringContaining("load-") }]);
    expect(images[0].files[0].stagedName).not.toBe(images[0].stagedName);
    expect(serializeDocJson(reopened)).toBe(json);
  });

  it("keeps the original of a copy when the other one goes back to it", async () => {
    const edited = await annotatedImage(await open(plain), { layers: [], edits: [crop] }, env());
    const item = { ...plain, staged: edited.stagedName, name: edited.assetName, files: edited.files, extra: edited.extra };
    const tools = env();
    const stageFile = async (file) => ({ ...await tools.stageFile(file), stagedName: "back" });
    const restored = await annotatedImage(await open(item), { layers: [], edits: [] }, { ...tools, stageFile });
    const { images } = reopenDoc({ title: "n", blocks: [{ id: "b", type: "paragraph", children: [makeImageChip(restored), makeImageChip(edited)] }] });
    expect(images[1].files).toMatchObject([{ role: "original", stagedName: expect.stringContaining("load-") }]);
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
