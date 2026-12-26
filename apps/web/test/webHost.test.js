import { describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "@/lib/storage.ts";
import { createWebHost } from "@/lib/webHost.ts";

function fakeEnv(overrides = {}) {
  const clicks = [];
  const revoked = [];
  const anchor = {
    style: {},
    click: () => clicks.push({ href: anchor.href, download: anchor.download }),
    remove: () => {},
  };
  const env = {
    location: { protocol: "https:" },
    isSecureContext: true,
    Blob,
    URL: {
      createObjectURL: (blob) => `blob:${blob.size}`,
      revokeObjectURL: (url) => revoked.push(url),
    },
    document: {
      createElement: () => anchor,
      body: { appendChild: () => {} },
    },
    setTimeout: (fn) => { fn(); return 1; },
    navigator: {},
    ...overrides,
  };
  return { env, clicks, revoked };
}

function fakeFile(name, bytes) {
  return {
    name,
    size: bytes.byteLength,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
  };
}

describe("WebHost", () => {
  it("declares view/edit features without history and hides clipboard image outside a secure context", () => {
    const { env } = fakeEnv({ isSecureContext: false, navigator: {} });
    const host = createWebHost({ env, storage: createMemoryStorage() });
    expect(host.features.history).toBe(false);
    expect(host.features.clipboardImage).toBe(false);
    expect("history" in host).toBe(false);
  });

  it("checks the archive size against the core limits before reading the File", async () => {
    let read = 0;
    const file = {
      name: "grande.carpi",
      size: 20,
      async arrayBuffer() { read += 1; return new ArrayBuffer(20); },
    };
    const env = fakeEnv().env;
    const host = createWebHost({
      env,
      initialFile: { path: "grande.carpi", file, handle: null },
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 10 }),
    });
    await expect(host.bytes.openFile()).rejects.toThrow(/búfer/);
    expect(read).toBe(0);
  });

  it("checks the archive size against the WASM memory budget before reading the File", async () => {
    let read = 0;
    const file = {
      name: "grande.carpi",
      size: 20,
      async arrayBuffer() { read += 1; return new ArrayBuffer(20); },
    };
    const host = createWebHost({
      env: fakeEnv().env,
      initialFile: { path: "grande.carpi", file, handle: null },
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 10, wasmMaxBufferBytes: 1000 }),
    });
    await expect(host.bytes.openFile()).rejects.toThrow(/memoria del navegador/);
    expect(read).toBe(0);
  });

  it("keeps the File System Access handle and reuses it on save", async () => {
    const writes = [];
    const permissions = [];
    const handle = {
      name: "nota.carpi",
      async queryPermission() { return "prompt"; },
      async requestPermission(options) {
        permissions.push(options.mode);
        return "granted";
      },
      async createWritable() {
        return {
          async write(bytes) { writes.push(new Uint8Array(bytes)); },
          async close() {},
        };
      },
    };
    const { env } = fakeEnv({
      showOpenFilePicker: async () => [handle],
      showSaveFilePicker: async () => { throw new Error("should not ask again"); },
      navigator: {},
    });
    const host = createWebHost({
      env,
      initialFile: { path: "nota.carpi", file: fakeFile("nota.carpi", new Uint8Array([1, 2])), handle },
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 100 }),
      checkSize: () => {},
    });
    const opened = await host.bytes.openFile();
    expect(opened.path).toBe("nota.carpi");
    expect([...opened.bytes]).toEqual([1, 2]);
    const saved = await host.bytes.saveFile({ path: "otro-nombre.carpi", bytes: new Uint8Array([3, 4]) });
    expect(saved.path).toBe("nota.carpi");
    expect(permissions).toEqual(["readwrite"]);
    expect(writes).toEqual([new Uint8Array([3, 4])]);
  });

  it("falls back to a Blob download with a normalized name", async () => {
    const { env, clicks, revoked } = fakeEnv({ navigator: {} });
    const host = createWebHost({
      env,
      initialFile: { path: "dir/Mi nota", file: fakeFile("Mi nota", new Uint8Array([1])), handle: null },
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 100 }),
      checkSize: () => {},
    });
    const saved = await host.bytes.saveFile({ path: "dir/Mi nota", bytes: new Uint8Array([9]) });
    expect(saved.path).toBe("Mi nota.carpi");
    expect(clicks[0].download).toBe("Mi nota.carpi");
    expect(revoked).toEqual(["blob:1"]);
  });

  it("stages blobs, slices a head and revokes URLs on dispose", async () => {
    const { env, revoked } = fakeEnv({ navigator: {} });
    const storage = createMemoryStorage();
    const host = createWebHost({ env, storage });
    const bytes = new Uint8Array(20).fill(7);
    const staged = await host.bytes.stageAsset({ name: "foto.png", blob: new Blob([bytes]) });
    expect(staged.sizeBytes).toBe(20);
    expect([...await host.bytes.headOf(staged.stagedName, 4)]).toEqual([7, 7, 7, 7]);
    expect([...(await host.bytes.readAsset(staged.stagedName))].length).toBe(20);
    const url = await host.bytes.urlFor(staged.stagedName);
    expect(url).toBe("blob:20");
    await host.dispose();
    expect(revoked).toEqual(["blob:20"]);
    expect(await storage.get(staged.stagedName)).toBeNull();
  });

  it("asks showSaveFilePicker with suggestedName for save-as instead of overwriting the current handle", async () => {
    const oldWrites = [];
    const newWrites = [];
    const makeHandle = (name, writes) => ({
      name,
      async queryPermission() { return "granted"; },
      async createWritable() {
        return {
          async write(bytes) { writes.push(new Uint8Array(bytes)); },
          async close() {},
        };
      },
    });
    const oldHandle = makeHandle("nota.carpi", oldWrites);
    const newHandle = makeHandle("nuevo.carpi", newWrites);
    const pickerCalls = [];
    const { env } = fakeEnv({
      showOpenFilePicker: async () => [oldHandle],
      showSaveFilePicker: async (options) => { pickerCalls.push(options); return newHandle; },
      navigator: {},
    });
    const host = createWebHost({
      env,
      initialFile: { path: "nota.carpi", file: fakeFile("nota.carpi", new Uint8Array([1, 2])), handle: oldHandle },
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 100 }),
      checkSize: () => {},
    });
    const saved = await host.bytes.saveFile({ bytes: new Uint8Array([3, 4]), suggestedName: "nuevo.carpi" });
    expect(pickerCalls).toHaveLength(1);
    expect(pickerCalls[0].suggestedName).toBe("nuevo.carpi");
    expect(saved.path).toBe("nuevo.carpi");
    expect(oldWrites).toHaveLength(0);
    expect(newWrites).toEqual([new Uint8Array([3, 4])]);
    await host.bytes.saveFile({ path: "nuevo.carpi", bytes: new Uint8Array([5]) });
    expect(pickerCalls).toHaveLength(1);
    expect(newWrites.at(-1)).toEqual(new Uint8Array([5]));
  });

  it("notifies onFileChange and exposes getCurrentFile after opening a file", async () => {
    const changes = [];
    const { env } = fakeEnv({ navigator: {} });
    const host = createWebHost({
      env,
      initialFile: { path: "nota.carpi", file: fakeFile("nota.carpi", new Uint8Array([1, 2])), handle: null },
      onFileChange: (file) => changes.push(file),
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 100 }),
      checkSize: () => {},
    });
    expect(host.getCurrentFile()).toEqual({ path: "nota.carpi", hasHandle: false });
    await host.bytes.openFile();
    expect(changes).toEqual([{ path: "nota.carpi", hasHandle: false }]);
    expect(host.getCurrentFile()).toEqual({ path: "nota.carpi", hasHandle: false });
  });

  it("picks a destination handle on save-as, reports it and reuses it for later saves", async () => {
    const writes = [];
    const pickerCalls = [];
    const changes = [];
    const pickedHandle = {
      name: "elegido.carpi",
      async queryPermission() { return "granted"; },
      async createWritable() {
        return {
          async write(bytes) { writes.push(new Uint8Array(bytes)); },
          async close() {},
        };
      },
    };
    const { env } = fakeEnv({
      showOpenFilePicker: async () => [],
      showSaveFilePicker: async (options) => {
        pickerCalls.push(options);
        return pickedHandle;
      },
      navigator: {},
    });
    const host = createWebHost({
      env,
      onFileChange: (file) => changes.push(file),
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 100 }),
      checkSize: () => {},
    });
    expect(host.getCurrentFile()).toEqual({ path: null, hasHandle: false });

    const first = await host.bytes.saveFile({ bytes: new Uint8Array([3, 4]), suggestedName: "elegido.carpi" });
    expect(first.path).toBe("elegido.carpi");
    expect(pickerCalls).toHaveLength(1);
    expect(pickerCalls[0].suggestedName).toBe("elegido.carpi");
    expect(changes.at(-1)).toEqual({ path: "elegido.carpi", hasHandle: true });
    expect(host.getCurrentFile()).toEqual({ path: "elegido.carpi", hasHandle: true });

    const second = await host.bytes.saveFile({ path: "elegido.carpi", bytes: new Uint8Array([5]) });
    expect(second.path).toBe("elegido.carpi");
    expect(pickerCalls).toHaveLength(1);
    expect(writes).toEqual([new Uint8Array([3, 4]), new Uint8Array([5])]);
    expect(changes.at(-1)).toEqual({ path: "elegido.carpi", hasHandle: true });
  });

  it("returns {cancelled:true} when the FSA save picker is aborted", async () => {
    const { env } = fakeEnv({
      showOpenFilePicker: async () => [],
      showSaveFilePicker: async () => {
        const error = new Error("abort");
        error.name = "AbortError";
        throw error;
      },
      navigator: {},
    });
    const host = createWebHost({
      env,
      storage: createMemoryStorage(),
      getLimits: () => ({ wasmMemoryBudget: 100, wasmMaxBufferBytes: 100 }),
      checkSize: () => {},
    });
    const saved = await host.bytes.saveFile({ bytes: new Uint8Array([1]), suggestedName: "x.carpi" });
    expect(saved).toEqual({ cancelled: true });
  });

  it("opens allowed links in a new tab with noopener through system.openUrl", async () => {
    const calls = [];
    const view = { opener: { close() {} } };
    const { env } = fakeEnv({
      open: (url, target, features) => {
        calls.push({ url, target, features });
        return view;
      },
      navigator: {},
    });
    const host = createWebHost({ env, storage: createMemoryStorage() });
    host.system.openUrl("https://example.com");
    expect(calls).toEqual([{ url: "https://example.com", target: "_blank", features: "noopener" }]);
    expect(view.opener).toBeNull();
  });

  it("creates one URL per staged asset and revokes it even when requests overlap or the host closes", async () => {
    const created = [];
    const revoked = [];
    const { env } = fakeEnv({
      navigator: {},
      URL: {
        createObjectURL: () => { created.push(`blob:${created.length}`); return created.at(-1); },
        revokeObjectURL: (url) => revoked.push(url),
      },
    });
    const host = createWebHost({ env, storage: createMemoryStorage() });
    const first = await host.bytes.stageAsset({ name: "a.png", bytes: new Uint8Array([1]) });
    const second = await host.bytes.stageAsset({ name: "b.png", bytes: new Uint8Array([2]) });
    const urls = await Promise.all([host.bytes.urlFor(first.stagedName), host.bytes.urlFor(first.stagedName)]);
    expect(urls).toEqual(["blob:0", "blob:0"]);
    const pending = host.bytes.urlFor(second.stagedName);
    await host.dispose();
    await pending;
    expect(created).toHaveLength(2);
    expect(revoked).toEqual(created);
  });

  it("trims allowed links and rejects unsafe schemes and inner control characters through system.openUrl", () => {
    const calls = [];
    const { env } = fakeEnv({
      open: (url, target, features) => {
        calls.push({ url, target, features });
        return { opener: null };
      },
      navigator: {},
    });
    const host = createWebHost({ env, storage: createMemoryStorage() });
    for (const [input, expected] of [
      ["https://example.com", "https://example.com"],
      ["http://example.com/a", "http://example.com/a"],
      ["mailto:ana@example.com", "mailto:ana@example.com"],
      ["  https://example.com  ", "https://example.com"],
    ]) {
      calls.length = 0;
      host.system.openUrl(input);
      expect(calls).toEqual([{ url: expected, target: "_blank", features: "noopener" }]);
    }
    for (const input of ["javascript:alert(1)", "file:///etc/passwd", "https://exa\nmple.com", "nota", ""]) {
      calls.length = 0;
      host.system.openUrl(input);
      expect(calls).toEqual([]);
    }
  });

  it("writes a pending PNG synchronously and propagates rejections", async () => {
    const write = vi.fn(async () => {});
    class ClipboardItem { constructor(items) { this.items = items; } }
    const { env } = fakeEnv({ navigator: { clipboard: { write } }, ClipboardItem });
    const host = createWebHost({ env, storage: createMemoryStorage() });
    expect(host.features.clipboardImageWrite).toBe(true);
    const pending = Promise.resolve(new Blob(["png"], { type: "image/png" }));
    const done = host.system.clipboard.writeImage(pending);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0][0].items).toEqual({ "image/png": pending });
    await done;
    await host.system.clipboard.writeImage(new Uint8Array([1, 2]));
    expect(write.mock.calls[1][0][0].items["image/png"].type).toBe("image/png");
    write.mockRejectedValueOnce(new Error("denied"));
    await expect(host.system.clipboard.writeImage(pending)).rejects.toThrow("denied");

    const insecure = createWebHost({
      env: fakeEnv({ isSecureContext: false, navigator: { clipboard: { write } }, ClipboardItem }).env,
      storage: createMemoryStorage(),
    });
    expect(insecure.features.clipboardImageWrite).toBe(false);
    await expect(insecure.system.clipboard.writeImage(pending)).rejects.toThrow();
  });

  it("rejects when clipboard text is denied or unavailable instead of reporting it empty", async () => {
    const text = (clipboard) => createWebHost({
      env: fakeEnv({ navigator: clipboard ? { clipboard } : {} }).env,
      storage: createMemoryStorage(),
    }).system.clipboard.readText();
    await expect(text({ readText: async () => "hola" })).resolves.toBe("hola");
    await expect(text({ readText: async () => { throw new Error("denied"); } })).rejects.toThrow("denied");
    await expect(text(null)).rejects.toThrow();
  });

  it("reads clipboard images only when the capability is enabled", async () => {
    const { env } = fakeEnv({
      navigator: {
        clipboard: {
          read: async () => [{
            types: ["image/png"],
            getType: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
          }],
        },
      },
      ClipboardItem: class {},
    });
    const host = createWebHost({ env, storage: createMemoryStorage() });
    expect(host.features.clipboardImage).toBe(true);
    const image = await host.system.clipboard.readImage();
    expect(image.type).toBe("image/png");
    expect(image.name).toBe("clipboard.png");
    expect(image.blob.size).toBe(3);
  });

  it("downloads an exported zip without touching the open note and prints", async () => {
    let printed = 0;
    const { env, clicks } = fakeEnv({ print: () => { printed += 1; } });
    const host = createWebHost({ env });
    const saved = await host.system.saveExport({ name: "nota.zip", type: "application/zip", bytes: new Uint8Array([1]) });
    expect(saved).toEqual({ path: "nota.zip" });
    expect(clicks.map(({ download }) => download)).toEqual(["nota.zip"]);
    expect(host.getCurrentFile().path).toBeNull();
    host.system.print();
    expect(printed).toBe(1);
  });
});
