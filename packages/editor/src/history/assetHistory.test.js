import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { assetCommits, assetTrailers, readAssetVersion } from "@/history/assetHistory.ts";
import { initCore } from "@/core.ts";

beforeAll(() => initCore(readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"))));

const commit = (id, trailers = []) => ({ id, trailers });

it("lists the checkpoints of an attachment plus the one before its first edit", () => {
  const commits = [commit("5"), commit("4", assetTrailers("a")), commit("3", assetTrailers("b")), commit("2", assetTrailers("a")), commit("1"), commit("0")];
  expect(assetCommits(commits, "a").map(({ id }) => id)).toEqual(["4", "2", "1"]);
  expect(assetCommits(commits, "b").map(({ id }) => id)).toEqual(["3", "2"]);
  expect(assetCommits([commit("9", assetTrailers("a"))], "a").map(({ id }) => id)).toEqual(["9"]);
  expect(assetCommits(commits, "z")).toEqual([]);
});

describe("readAssetVersion", () => {
  const chip = {
    type: "chip", id: "a", archivePath: "assets/02-foto.png", assetName: "foto.png", width: 5, height: 4, sizeBytes: 3, future: 1,
    files: [{ archivePath: "assets/02-foto.jpg", assetName: "foto.jpg", role: "original" }],
  };
  const other = { type: "chip", id: "b", archivePath: "assets/01-otra.png", assetName: "otra.png" };
  const docWith = (chips, version = 3) => JSON.stringify({ version, blocks: [{ id: "t", type: "table", rows: [[chips]] }] });
  const historyOf = (docJson) => ({
    readDoc: async () => docJson,
    stageAssets: vi.fn(async (_id, names) => names.map((name) => ({ name, stagedName: `new-${name}`, sizeBytes: 7 }))),
  });

  it("stages only the files of that attachment and rebuilds its image", async () => {
    const history = historyOf(docWith([other, chip]));
    const { image } = await readAssetVersion(history, "c1", "a");
    expect(history.stageAssets).toHaveBeenCalledWith("c1", ["02-foto.png", "02-foto.jpg"]);
    expect(image).toMatchObject({
      stagedName: "new-02-foto.png", assetName: "foto.png", width: 5, height: 4, sizeBytes: 7, extra: { future: 1 },
      files: [{ stagedName: "new-02-foto.jpg", role: "original" }],
    });
  });

  it.each([
    ["the attachment is missing", docWith([other])],
    ["a newer version wrote it", docWith([chip], 99)],
    ["the document is unreadable", null],
    ["it has no blocks", "{}"],
  ])("returns null when %s", async (_name, docJson) => {
    const history = historyOf(docJson);
    expect(await readAssetVersion(history, "c1", "a")).toBeNull();
    expect(history.stageAssets).not.toHaveBeenCalled();
  });
});
