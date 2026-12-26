import { describe, expect, it, vi } from "vitest";
import { toPngBlob } from "@/assets/imageCopy.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff]);

function fakeEnv({ natural = [40, 30], fails = false, encoded = new Blob(["png"], { type: "image/png" }), draw = () => {} } = {}) {
  const drawn = [];
  const canvas = {
    getContext: () => ({ drawImage: (...args) => { draw(); drawn.push(args.slice(1)); } }),
    toBlob: (resolve) => resolve(encoded),
  };
  const document = {
    createElement(tag) {
      if (tag === "canvas") return canvas;
      return {
        naturalWidth: natural[0],
        naturalHeight: natural[1],
        set src(_url) { queueMicrotask(() => (fails ? this.onerror() : this.onload())); },
      };
    },
  };
  const URL = { createObjectURL: vi.fn(() => "blob:1"), revokeObjectURL: vi.fn() };
  return { env: { document, URL }, canvas, drawn, URL };
}

describe("toPngBlob", () => {
  it("keeps PNG bytes untouched, judging by content and not by the declared type", async () => {
    const { env, URL } = fakeEnv();
    const blob = await toPngBlob({ bytes: PNG, type: "image/jpeg" }, env);
    expect(blob.type).toBe("image/png");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("converts other formats at their natural size, even when they claim to be PNG", async () => {
    const { env, canvas, drawn, URL } = fakeEnv();
    const blob = await toPngBlob({ bytes: JPEG, type: "image/png", width: 9, height: 9 }, env);
    expect(blob.type).toBe("image/png");
    expect([canvas.width, canvas.height]).toEqual([40, 30]);
    expect(drawn).toEqual([[0, 0, 40, 30]]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
  });

  it("sizes an SVG without intrinsic size from the chip or a default", async () => {
    const svg = { bytes: new TextEncoder().encode("<svg/>"), type: "image/svg+xml" };
    const chip = fakeEnv({ natural: [0, 0] });
    await toPngBlob({ ...svg, width: 200, height: 100 }, chip.env);
    expect(chip.drawn).toEqual([[0, 0, 200, 100]]);
    const unknown = fakeEnv({ natural: [0, 0] });
    await toPngBlob(svg, unknown.env);
    expect(unknown.drawn).toEqual([[0, 0, 1024, 768]]);
  });

  it.each([
    ["decoding fails", { fails: true }],
    ["encoding returns nothing", { encoded: null }],
    ["the canvas is tainted", { draw: () => { throw new Error("tainted"); } }],
  ])("rejects and releases the URL when %s", async (_name, options) => {
    const { env, URL } = fakeEnv(options);
    await expect(toPngBlob({ bytes: JPEG, type: "image/jpeg" }, env)).rejects.toThrow();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});
