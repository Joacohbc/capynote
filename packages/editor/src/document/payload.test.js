import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { archiveStagedName, createAssetStore, safeStagedComponent } from "@/assets/assetStore.ts";
import { initCore, limits } from "@/core.ts";
import { serializeDocJson } from "@/document/docJson.ts";
import { makeImageChip } from "@/document/runs.ts";
import { buildPayload, checkpointRequestOf, collectPayloadAssets, exportRequestOf, packInputOf, zipExportOf } from "@/document/payload.ts";

const wasmBytes = readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));
beforeAll(async () => { await initCore(wasmBytes); });

const text = (value) => ({ type: "text", text: value, bold: false, italic: false, underline: false, strike: false, code: false, link: null });

describe("payload", () => {
  it("exports what the note shows and its sources, never the original of an edited image", () => {
    const edited = makeImageChip({
      assetName: "foto.png", stagedName: "edited", sizeBytes: 1,
      files: [{ archivePath: "assets/foto.png", assetName: "foto.png", stagedName: "secret", role: "original" }],
    });
    const diagram = makeImageChip({
      assetName: "dibujo.svg", stagedName: "svg", sizeBytes: 1,
      files: [{ archivePath: "assets/dibujo.excalidraw", assetName: "dibujo.excalidraw", stagedName: "scene", role: "source" }],
    });
    const doc = { title: "Nota", blocks: [{ id: "b1", type: "paragraph", children: [edited, diagram] }] };
    const request = exportRequestOf(doc, "token/");
    expect(request.assets.map(({ stagedName }) => stagedName)).toEqual(["edited", "svg", "scene"]);
    expect(request.markdown).toBe("![foto.png](token/01-foto.png)![dibujo.svg](token/02-dibujo.svg)");
    expect(collectPayloadAssets(doc).map(({ stagedName }) => stagedName)).toContain("secret");

    const zip = zipExportOf(doc);
    expect(zip.assets.map(({ stagedName }) => stagedName)).toEqual(["edited", "svg"]);
    expect(zip.markdown).toBe("![foto.png](assets/01-foto.png)![dibujo.svg](assets/02-dibujo.svg)\n");
  });

  it("keeps v3 meta untouched and bumps meta version only for media chips", () => {
    const image = makeImageChip({ assetName: "a.png", stagedName: "s1", width: 10, height: 10, sizeBytes: 1 });
    const doc = { title: "Nota", blocks: [{ id: "b1", type: "paragraph", children: [text("hola"), image] }] };
    const v3 = buildPayload(doc, { meta: { version: 3, custom: 1 }, sourceVersion: 3, limits: limits() });
    expect(JSON.parse(v3.meta)).toEqual({ version: 3, custom: 1 });
    expect(v3.markdown).toBe("hola![a.png](assets/01-a.png)\n");
    expect(v3.sourceVersion).toBe(3);

    const video = makeImageChip({ assetName: "clip.mp4", stagedName: "s2", media: "video", sizeBytes: 2 });
    const mediaDoc = { title: "Nota", blocks: [{ id: "b1", type: "paragraph", children: [video] }] };
    const v4 = buildPayload(mediaDoc, { meta: { version: 3 }, sourceVersion: 3, limits: limits() });
    expect(JSON.parse(v4.meta).version).toBe(4);
    expect(v4.markdown).toBe("[Video: clip.mp4](assets/01-clip.mp4)\n");
  });

  it("stamps media notes as fixed v4 regardless of maxDocJsonVersion", () => {
    const video = makeImageChip({ assetName: "clip.mp4", stagedName: "s2", media: "video", sizeBytes: 2 });
    const mediaDoc = { title: "Nota", blocks: [{ id: "b1", type: "paragraph", children: [video] }] };
    const payload = buildPayload(mediaDoc, {
      meta: { version: 3 },
      sourceVersion: 3,
      limits: { ...limits(), maxDocJsonVersion: 9 },
    });
    expect(JSON.parse(payload.meta).version).toBe(4);
    const current = limits();
    const previous = current.maxDocJsonVersion;
    try {
      current.maxDocJsonVersion = 5;
      expect(JSON.parse(serializeDocJson(mediaDoc)).version).toBe(4);
    } finally {
      current.maxDocJsonVersion = previous;
    }
  });

  it("deduplicates staged and export assets across chips and their files", () => {
    const a = makeImageChip({
      assetName: "a.png",
      stagedName: "same",
      sizeBytes: 1,
      files: [{ assetName: "data.json", archivePath: "assets/data.json", stagedName: "side", sizeBytes: 2 }],
    });
    const b = makeImageChip({ assetName: "b.png", stagedName: "same", sizeBytes: 1 });
    const doc = { title: "Dup", blocks: [{ id: "b1", type: "paragraph", children: [a, b] }] };
    const assets = collectPayloadAssets(doc);
    expect(assets).toEqual([
      { stagedName: "same", exportName: "01-a.png" },
      { stagedName: "side", exportName: "01-data.json" },
    ]);
    const input = packInputOf({ ...buildPayload(doc, { meta: { version: 3 }, sourceVersion: 3, limits: limits() }) }, 1700000000000);
    expect(input.assets).toEqual([{ exportName: "01-a.png" }, { exportName: "01-data.json" }]);
    expect(input.sourceVersion).toBe(3);
    expect(input.clockMs).toBe(1700000000000);
  });

  it("builds checkpoint requests with asset names and message", () => {
    const chip = makeImageChip({ assetName: "a.png", stagedName: "s1", sizeBytes: 1 });
    const doc = { title: "Nota", blocks: [{ id: "b1", type: "paragraph", children: [chip] }] };
    const request = checkpointRequestOf(doc, { meta: { version: 3 }, sourceVersion: 3, limits: limits(), message: "Editar" });
    expect(request.message).toBe("Editar");
    expect(request.assets).toEqual([{ stagedName: "s1", exportName: "01-a.png" }]);
  });

  it("resolves archive, host and memory assets through the asset store", async () => {
    const archive = new Uint8Array([1, 2, 3]);
    const staged = new Uint8Array([4, 5]);
    const core = {
      assetBytes: (_bytes, index) => new Uint8Array([index]),
    };
    const host = {
      bytes: {
        readAsset: async (name) => (name === "staged-1" ? staged : new Uint8Array()),
      },
    };
    const store = createAssetStore({
      core,
      host,
      sourceBytes: archive,
      openedAssets: [{ index: 7, path: "assets/01-foto.png", name: "01-foto.png", sizeBytes: 3 }],
    });
    const lookup = store.lookup();
    const loaded = lookup.get("assets/01-foto.png");
    expect(loaded.stagedName).toBe("load-7-01-foto.png");
    expect(await store.bytesOf(loaded.stagedName)).toEqual(new Uint8Array([7]));
    store.addStaged({ stagedName: "staged-1", assetName: "nuevo.png", sizeBytes: 2 });
    expect(await store.bytesOf("staged-1")).toBe(staged);
    const memoryName = store.addMemory("viejo.png", new Uint8Array([9]), "jump-host-viejo.png");
    expect(store.lookup().get("assets/viejo.png").stagedName).toBe(memoryName);
    expect(await store.bytesOf(memoryName)).toEqual(new Uint8Array([9]));
    expect(store.stagedNameFor(loaded.stagedName)).toBe("load-7-01-foto.png");
    expect(store.stagedNameFor(memoryName)).toBe("jump-host-viejo.png");
    store.dispose();
  });

  it("maps capy-compatible archive names to safe staged names and resolves by archive identity", () => {
    expect(safeStagedComponent("aux.png")).toBe("aux.png");
    expect(safeStagedComponent("a:b?.png")).toBe("a_b_.png");
    expect(safeStagedComponent("...")).toBe("asset");
    expect(archiveStagedName(3, "aux.png")).toBe("load-3-aux.png");
    expect(archiveStagedName(4, "a:b.png")).toBe("load-4-a_b.png");
    const store = createAssetStore({
      core: { assetBytes: () => new Uint8Array() },
      host: { bytes: { readAsset: async () => new Uint8Array() } },
      sourceBytes: new Uint8Array(),
      openedAssets: [
        { index: 3, path: "assets/aux.png", name: "aux.png", sizeBytes: 1 },
        { index: 4, path: "assets/a:b.png", name: "a:b.png", sizeBytes: 1 },
      ],
    });
    expect(store.stagedNameFor("load-3-aux.png")).toBe("load-3-aux.png");
    const match = store.resolveArchive({ index: 4, assetName: "a:b.png", archivePath: "assets/a:b.png" });
    expect(match.stagedName).toBe("load-4-a_b.png");
    expect(store.resolveArchive({ index: 3, assetName: "a:b.png", archivePath: "assets/a:b.png" })).toBeNull();
    expect(store.resolveArchive({ index: 4, assetName: "a:b.png", archivePath: "assets/02-a-b.png" })).toBeNull();
    store.dispose();
  });
});
