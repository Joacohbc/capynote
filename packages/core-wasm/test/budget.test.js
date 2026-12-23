import { beforeEach, describe, expect, it, vi } from "vitest";

const wasm = vi.hoisted(() => ({
  init: vi.fn(async () => ({})),
  open: vi.fn(),
  assetBytes: vi.fn(),
  bundleBytes: vi.fn(),
  inspect: vi.fn(),
  sourceVersion: vi.fn(),
  limits: vi.fn(),
  thresholdWarnings: vi.fn(),
  pack: vi.fn(() => new Uint8Array()),
}));

vi.mock("../pkg/carpinote_core_wasm.js", () => ({
  default: wasm.init,
  open: wasm.open,
  assetBytes: wasm.assetBytes,
  bundleBytes: wasm.bundleBytes,
  inspect: wasm.inspect,
  sourceVersion: wasm.sourceVersion,
  limits: wasm.limits,
  thresholdWarnings: wasm.thresholdWarnings,
  pack: wasm.pack,
}));

import { assetBytes, bundleBytes, inspect, open, pack, sourceVersion } from "../index.ts";

beforeEach(() => {
  vi.clearAllMocks();
  wasm.limits.mockReturnValue({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 1000 });
});

describe("pre-call budget checks", () => {
  it("rejects archive bytes above a small memory budget before calling wasm", () => {
    const bytes = new Uint8Array(101);
    expect(() => open(bytes)).toThrowError(/memoria del navegador/);
    expect(() => assetBytes(bytes, 0)).toThrowError(/memoria del navegador/);
    expect(() => bundleBytes(bytes, 0)).toThrowError(/memoria del navegador/);
    expect(wasm.open).not.toHaveBeenCalled();
    expect(wasm.assetBytes).not.toHaveBeenCalled();
    expect(wasm.bundleBytes).not.toHaveBeenCalled();
    expect(() => inspect(bytes)).toThrowError(/memoria del navegador/);
    expect(() => sourceVersion(bytes)).toThrowError(/memoria del navegador/);
    expect(wasm.inspect).not.toHaveBeenCalled();
    expect(wasm.sourceVersion).not.toHaveBeenCalled();
  });

  it("rejects archives and assets above the max buffer before calling wasm", () => {
    wasm.limits.mockReturnValue({ wasmMemoryBudget: 1000, wasmMaxBufferBytes: 50 });
    expect(() => open(new Uint8Array(51))).toThrowError(/búfer/);
    expect(wasm.open).not.toHaveBeenCalled();
    expect(() =>
      pack(
        {
          markdown: "a",
          docJson: "b",
          meta: "c",
          sourceVersion: 3,
          clockMs: 1,
          assets: [{ exportName: "01-a.png" }],
        },
        [new Uint8Array(51)],
      ),
    ).toThrowError(/búfer/);
    expect(wasm.pack).not.toHaveBeenCalled();
  });

  it("rejects pack strings and binaries above a small memory budget before calling wasm", () => {
    expect(() =>
      pack(
        {
          markdown: "x".repeat(40),
          docJson: "{}",
          meta: "{}",
          sourceVersion: 3,
          clockMs: 1,
          assets: [],
        },
        [],
      ),
    ).toThrowError(/memoria del navegador/);
    expect(wasm.pack).not.toHaveBeenCalled();

    wasm.limits.mockReturnValue({ wasmMemoryBudget: 200, wasmMaxBufferBytes: 1000 });
    expect(() =>
      pack(
        {
          markdown: "a",
          docJson: "b",
          meta: "c",
          sourceVersion: 3,
          clockMs: 1,
          assets: [],
        },
        [new Uint8Array(150)],
      ),
    ).toThrowError(/memoria del navegador/);
    expect(wasm.pack).not.toHaveBeenCalled();
  });

  it("calls wasm when inputs fit", () => {
    const result = { markdown: "ok" };
    wasm.open.mockReturnValue(result);
    expect(open(new Uint8Array(10))).toBe(result);
    expect(wasm.open).toHaveBeenCalledTimes(1);
  });
});
