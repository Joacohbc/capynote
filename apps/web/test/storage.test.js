import { describe, expect, it } from "vitest";
import {
  createIdbAdapter,
  createMemoryStorage,
  createOpfsAdapter,
  openWebStorage,
  selectStorageKind,
} from "@/lib/storage.js";

function fakeOpfsDir() {
  const files = new Map();
  const dir = {
    files,
    async getFileHandle(name, options = {}) {
      if (!files.has(name) && !options.create) {
        const error = new Error("missing");
        error.name = "NotFoundError";
        throw error;
      }
      if (!files.has(name)) files.set(name, new Blob([]));
      return {
        async createWritable() {
          let pending = null;
          return {
            async write(data) { pending = data; },
            async close() { files.set(name, pending); },
            async abort() {},
          };
        },
        async getFile() { return files.get(name); },
      };
    },
    async removeEntry(name) {
      if (!files.has(name)) {
        const error = new Error("missing");
        error.name = "NotFoundError";
        throw error;
      }
      files.delete(name);
    },
    async *entries() {
      for (const [name, blob] of files) yield [name, blob];
    },
  };
  return dir;
}

function fakeIdb() {
  const store = new Map();
  const makeRequest = (work) => {
    const request = {};
    queueMicrotask(() => {
      try {
        request.result = work();
        request.onsuccess?.();
      } catch (error) {
        request.error = error;
        request.onerror?.();
      }
    });
    return request;
  };
  const db = {
    transaction: () => ({
      objectStore: () => ({
        put: (blob, key) => makeRequest(() => { store.set(key, blob); }),
        get: (key) => makeRequest(() => store.get(key)),
        delete: (key) => makeRequest(() => { store.delete(key); }),
        clear: () => makeRequest(() => { store.clear(); }),
      }),
    }),
  };
  return { db, store };
}

describe("storage adapters", () => {
  it("selects OPFS first, then IndexedDB, then memory, and memory on file://", () => {
    expect(selectStorageKind({ isFile: false, opfs: true, indexedDB: true })).toBe("opfs");
    expect(selectStorageKind({ isFile: false, opfs: false, indexedDB: true })).toBe("idb");
    expect(selectStorageKind({ isFile: false, opfs: false, indexedDB: false })).toBe("memory");
    expect(selectStorageKind({ isFile: true, opfs: true, indexedDB: true })).toBe("memory");
  });

  it("implements the memory adapter", async () => {
    const storage = createMemoryStorage();
    const blob = new Blob(["hola"]);
    await storage.put("a", blob);
    expect(await storage.get("a")).toBe(blob);
    await storage.delete("a");
    expect(await storage.get("a")).toBeNull();
  });

  it("implements the OPFS adapter with fakes", async () => {
    const dir = fakeOpfsDir();
    const storage = createOpfsAdapter(dir);
    const blob = new Blob(["imagen"]);
    await storage.put("stage-1-a.png", blob);
    expect(await (await storage.get("stage-1-a.png")).text()).toBe("imagen");
    await storage.delete("stage-1-a.png");
    expect(await storage.get("stage-1-a.png")).toBeNull();
    await storage.put("b", new Blob(["b"]));
    await storage.clear();
    expect(dir.files.size).toBe(0);
  });

  it("implements the IndexedDB adapter with fakes", async () => {
    const { db, store } = fakeIdb();
    const storage = createIdbAdapter(db);
    const blob = new Blob(["video"]);
    await storage.put("k", blob);
    expect(store.get("k")).toBe(blob);
    expect(await (await storage.get("k")).text()).toBe("video");
    await storage.delete("k");
    expect(await storage.get("k")).toBeNull();
    await storage.put("x", blob);
    await storage.clear();
    expect(store.size).toBe(0);
  });

  it("falls back from a failing OPFS to IndexedDB", async () => {
    const { db } = fakeIdb();
    const env = {
      navigator: {
        storage: { getDirectory: async () => { throw new Error("blocked"); } },
      },
      indexedDB: {
        open: () => {
          const request = { result: db };
          queueMicrotask(() => request.onsuccess?.());
          return request;
        },
      },
    };
    const storage = await openWebStorage(env, { isFile: false, opfs: true, indexedDB: true });
    expect(storage.kind).toBe("idb");
  });

  it("uses memory storage on file://", async () => {
    const storage = await openWebStorage({}, { isFile: true, opfs: true, indexedDB: true });
    expect(storage.kind).toBe("memory");
  });
});
