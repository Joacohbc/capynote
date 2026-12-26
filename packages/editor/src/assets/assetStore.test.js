import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssetStore } from "@/assets/assetStore.ts";

function storeWith(assetName) {
  const host = { bytes: { readAsset: async () => new Uint8Array([1]), urlFor: async (name) => `blob:${name}` } };
  const store = createAssetStore({ core: {}, host });
  store.addStaged({ stagedName: "staged", assetName, sizeBytes: 1 });
  return store;
}

function fakeDecode(decode) {
  const decoded = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag) => {
    const element = create(tag);
    if (tag === "img") element.decode = () => { decoded.push(element.src); return decode(); };
    return element;
  });
  return decoded;
}

describe("urlFor", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives the URL of an SVG only once the engine has decoded it, and decodes it once", async () => {
    let finish;
    const decoded = fakeDecode(() => new Promise((resolve) => { finish = resolve; }));
    const store = storeWith("diagrama.svg");
    const ready = vi.fn();
    const url = store.urlFor("staged").then((value) => { ready(); return value; });
    await vi.waitFor(() => expect(decoded).toEqual(["blob:staged"]));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ready).not.toHaveBeenCalled();
    finish();
    expect(await url).toBe("blob:staged");
    await store.urlFor("staged");
    expect(decoded).toHaveLength(1);
  });

  it("still gives the URL of an SVG that cannot be decoded", async () => {
    fakeDecode(() => Promise.reject(new Error("broken")));
    expect(await storeWith("diagrama.svg").urlFor("staged")).toBe("blob:staged");
  });

  it("does not decode other images ahead", async () => {
    const decoded = fakeDecode(() => Promise.resolve());
    expect(await storeWith("foto.png").urlFor("staged")).toBe("blob:staged");
    expect(decoded).toEqual([]);
  });
});
