import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { assetBytes, bundleBytes, exportZip, init, inspect, limits, open, pack, sourceVersion, thresholdWarnings } from "../index.ts";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixturesDir = resolve(packageDir, "../../crates/carpinote-core/tests/fixtures");
const wasmBytes = readFileSync(join(packageDir, "pkg/carpinote_core_wasm_bg.wasm"));

const CASES = ["v3-text", "v3-images", "v4-media", "v4-associated", "v3-history"];

function readFixture(caseName) {
  const dir = join(fixturesDir, caseName);
  const input = JSON.parse(readFileSync(join(dir, "input.json"), "utf8"));
  const assets = (input.assets ?? []).map((asset) => new Uint8Array(readFileSync(join(dir, asset.file))));
  const bundle = input.bundleFile ? new Uint8Array(readFileSync(join(dir, input.bundleFile))) : undefined;
  const expected = new Uint8Array(readFileSync(join(dir, "expected.capynote")));
  return { input, assets, bundle, expected };
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function storedZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBytes = Buffer.from(name);
    const body = Buffer.from(content);
    const crc = crc32(body);

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);
    localParts.push(local, body);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centralParts.push(central);

    offset += local.length + body.length;
  }
  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...localParts, centralDir, eocd]));
}

function patchZipEntrySizes(bytes, entryName, size) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const target = Buffer.from(entryName);
  for (let i = 0; i + 46 <= bytes.length; i += 1) {
    const signature = view.getUint32(i, true);
    if (signature === 0x04034b50) {
      const nameLen = view.getUint16(i + 26, true);
      const start = i + 30;
      if (start + nameLen <= bytes.length && Buffer.from(bytes.subarray(start, start + nameLen)).equals(target)) {
        view.setUint32(i + 18, size, true);
        view.setUint32(i + 22, size, true);
      }
    } else if (signature === 0x02014b50) {
      const nameLen = view.getUint16(i + 28, true);
      const start = i + 46;
      if (start + nameLen <= bytes.length && Buffer.from(bytes.subarray(start, start + nameLen)).equals(target)) {
        view.setUint32(i + 20, size, true);
        view.setUint32(i + 24, size, true);
      }
    }
  }
  return bytes;
}

beforeAll(async () => {
  await init(wasmBytes);
});

describe("golden fixtures", () => {
  for (const caseName of CASES) {
    it(`${caseName}: packs byte-identically and opens back to its inputs`, () => {
      const { input, assets, bundle, expected } = readFixture(caseName);

      const packed = pack(input, assets, bundle);
      expect(packed).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(packed)).toEqual(Buffer.from(expected));

      const opened = open(expected);
      expect(opened.markdown).toBe(input.markdown);
      expect(opened.docJson).toBe(input.docJson);
      expect(opened.title).toBe(input.title.trim());
      expect(opened.sourceVersion).toBe(input.sourceVersion);
      expect(opened.readOnlyReason).toBeNull();
      const meta = JSON.parse(opened.meta);
      expect(meta.title).toBe(input.title.trim());
      expect(meta.updatedAt).toBe(input.clockMs);

      expect(opened.assets).toHaveLength(assets.length);
      opened.assets.forEach((asset, index) => {
        const fixtureAsset = input.assets[index];
        expect(asset.path).toBe(`assets/${fixtureAsset.exportName}`);
        expect(asset.name).toBe(fixtureAsset.exportName);
        expect(asset.sizeBytes).toBe(assets[index].length);
        expect(typeof asset.index).toBe("number");
        expect(Buffer.from(assetBytes(expected, asset.index))).toEqual(Buffer.from(assets[index]));
      });

      if (bundle) {
        expect(opened.history).not.toBeNull();
        expect(opened.history.sizeBytes).toBe(bundle.length);
        expect(typeof opened.history.index).toBe("number");
        expect(Buffer.from(bundleBytes(expected, opened.history.index))).toEqual(Buffer.from(bundle));
      } else {
        expect(opened.history).toBeNull();
      }

      expect(sourceVersion(expected)).toBe(input.sourceVersion);
      const inspection = inspect(expected);
      expect(Array.isArray(inspection.warnings)).toBe(true);
      expect(inspection.neededBytes).toBeGreaterThanOrEqual(expected.length);
      expect(inspection.neededMemory).toBeGreaterThan(0);
    });
  }
});

describe("safety and compatibility paths", () => {
  it("reports a v5 note as future version for the read-only path", () => {
    const v5 = storedZip([
      ["meta.json", JSON.stringify({ version: 5, title: "Futura" })],
      ["doc.json", JSON.stringify({ version: 5, title: "Futura", blocks: [] })],
      ["note.md", "# Futura\n"],
    ]);
    expect(sourceVersion(v5)).toBe(5);
    const opened = open(v5);
    expect(opened.sourceVersion).toBe(5);
    expect(opened.sourceVersion).toBeGreaterThan(limits().maxDocVersion);
    expect(opened.title).toBe("Futura");

    expect(() =>
      pack(
        {
          markdown: "# Futura\n",
          docJson: JSON.stringify({ version: 5, blocks: [] }),
          meta: JSON.stringify({ version: 5 }),
          title: "Futura",
          sourceVersion: 5,
          clockMs: 1700000000000,
        },
        [],
      ),
    ).toThrowError(Error);
  });

  it("throws a Spanish JS Error on a lying zip header", () => {
    const { expected } = readFixture("v3-text");
    const lying = patchZipEntrySizes(new Uint8Array(expected), "note.md", 2);
    let caught;
    try {
      open(lying);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toMatch(/declarado|tamaño/);
  });

  it("rejects pack input without sourceVersion", () => {
    const { input, assets, bundle } = readFixture("v3-text");
    const missing = { ...input };
    delete missing.sourceVersion;
    let caught;
    try {
      pack(missing, assets, bundle);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toMatch(/sourceVersion/);
  });

  it("rejects non-Uint8Array binary arguments", () => {
    const { input } = readFixture("v3-text");
    expect(() => pack(input, [[1, 2, 3]])).toThrowError(/Uint8Array/);
  });

  it("rejects a declared entry size above the WASM memory budget", () => {
    const { expected } = readFixture("v3-text");
    const huge = patchZipEntrySizes(new Uint8Array(expected), "note.md", 4_000_000_000);
    expect(() => open(huge)).toThrowError(/memoria del navegador/);
  });
});

describe("limits and thresholds", () => {
  it("exposes shared limits from the core", () => {
    const value = limits();
    expect(value.formatVersion).toBe(3);
    expect(value.maxDocVersion).toBe(4);
    expect(value.imageExts).toContain("png");
    expect(value.videoExts).toContain("mp4");
    expect(value.audioExts).toContain("opus");
    expect(value.alreadyCompressedExts).toContain("mp4");
    expect(value.maxImages).toBe(value.maxAssets);
    expect(value.maxHistoryBundleBytes).toBe(50 * 1024 * 1024);
    expect(value.wasmMemoryBudget).toBe(3 * 1024 * 1024 * 1024);
    expect(value.wasmMaxBufferBytes).toBe(1024 * 1024 * 1024);
  });

  it("returns only warnings that cross a threshold", () => {
    expect(thresholdWarnings({ blocks: 80 }, { blocks: 80 })).toEqual([]);
    const warnings = thresholdWarnings({ blocks: 80 }, { blocks: 81 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ key: "blocks", n: 81, limit: 80 });
  });
});

describe("exportZip", () => {
  it("writes a zip and rejects anything that is not bytes", () => {
    const zip = exportZip("hola", ["01-a.png"], [new Uint8Array([1, 2, 3])]);
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
    expect(new TextDecoder("latin1").decode(zip)).toContain("assets/01-a.png");
    expect(() => exportZip("hola", ["01-a.png"], [[1]])).toThrowError(/Uint8Array/);
    expect(() => exportZip("hola", ["../a.png"], [new Uint8Array()])).toThrowError();
  });
});
