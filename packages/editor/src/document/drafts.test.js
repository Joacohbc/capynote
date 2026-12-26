import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initCore } from "@/core.ts";
import { serializeDocJson } from "@/document/docJson.ts";
import { buildDraft, createDraftWriter, draftAssetLookup, draftsHookOf, hydrateDraft, parseDraft } from "@/document/drafts.ts";
import { makeImageChip } from "@/document/runs.ts";

beforeAll(() => initCore(readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"))));

function noteWithImage() {
  const chip = makeImageChip({ assetName: "foto.png", stagedName: "stage-1", sizeBytes: 3 });
  return { title: "Nota", blocks: [{ id: "b1", type: "paragraph", children: [chip] }] };
}

describe("draft storage", () => {
  it("prefers the drafts of the host and adapts the older form", async () => {
    const drafts = { write: vi.fn() };
    const legacy = { save: vi.fn(), load: vi.fn(async () => "guardado") };
    expect(draftsHookOf({ drafts, system: { draft: legacy } })).toBe(drafts);
    const hook = draftsHookOf({ system: { draft: legacy } });
    hook.write("texto");
    expect(legacy.save).toHaveBeenCalledWith("texto");
    expect(await hook.read()).toBe("guardado");
    expect(draftsHookOf({})).toBeNull();
  });

  it("only accepts text with a note inside", () => {
    for (const raw of [null, "", "{", "null", "[]", '{"docJson":1}', 7]) expect(parseDraft(raw)).toBeNull();
    expect(parseDraft('{"docJson":"{}"}')).toEqual({ docJson: "{}" });
  });

  it("restores a note only with all its attachments", async () => {
    const doc = noteWithImage();
    const record = { kind: "host", stagedName: "stage-1", name: "foto.png", sizeBytes: 3 };
    const assetStore = { recordOf: (name) => (name === "stage-1" ? record : null), addStaged: vi.fn() };
    const { snapshot, hostAssets } = buildDraft(doc, { title: "Nota", meta: {}, sourceVersion: 3, fileVersion: null, assetStore });
    expect(hostAssets).toEqual([{ key: "stage-1", name: "foto.png", sizeBytes: 3 }]);
    const draft = parseDraft(snapshot);
    const lookup = await draftAssetLookup(draft.assets, assetStore, { bytes: {} });
    expect(serializeDocJson(hydrateDraft(draft.docJson, lookup))).toBe(serializeDocJson(doc));
    expect(await draftAssetLookup(draft.assets, { ...assetStore, recordOf: () => null }, { bytes: {} })).toBeNull();
    expect(hydrateDraft(draft.docJson, new Map())).toBeNull();
  });
});

describe("draft writer", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function writer(options = {}) {
    const write = vi.fn(async () => {});
    const drafts = createDraftWriter({
      hook: () => ({ write }),
      build: () => ({ snapshot: "nota", hostAssets: [] }),
      isReadOnly: () => false,
      isDiscarded: () => false,
      ...options,
    });
    return { write, drafts };
  }

  it("writes once after the last change and not after a cancel", async () => {
    const { write, drafts } = writer();
    drafts.schedule();
    drafts.schedule();
    expect(drafts.isPending).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write.mock.calls).toEqual([["nota", []]]);
    expect(drafts.isPending).toBe(false);
    drafts.schedule();
    drafts.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    drafts.flushPending();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("schedules nothing in read-only or discarded notes, but still clears the draft", async () => {
    for (const state of [{ isReadOnly: () => true }, { isDiscarded: () => true }]) {
      const { write, drafts } = writer(state);
      drafts.schedule();
      await vi.advanceTimersByTimeAsync(1000);
      expect(write).not.toHaveBeenCalled();
      await drafts.clear();
      expect(write.mock.calls).toEqual([[null, undefined]]);
    }
  });
});
