// Staging and draft storage for the web host: OPFS when available, IndexedDB fallback, and an
// in-memory adapter for file://, tests and browsers without persistent storage. Never network.
import { t } from "capynote-editor";
import { detectCapabilities } from "@/lib/capabilities.ts";

const OPFS_DIR = "capynote-staging";
const DB_NAME = "capynote";
const STORE_NAME = "staging";

export function selectStorageKind(capabilities) {
  if (capabilities?.isFile) return "memory";
  if (capabilities?.opfs) return "opfs";
  if (capabilities?.indexedDB) return "idb";
  return "memory";
}

export function createMemoryStorage() {
  const map = new Map();
  return {
    kind: "memory",
    async put(key, blob) { map.set(key, blob); },
    async get(key) { return map.get(key) ?? null; },
    async delete(key) { map.delete(key); },
    async clear() { map.clear(); },
  };
}

export function createOpfsAdapter(dir) {
  return {
    kind: "opfs",
    async put(key, blob) {
      const handle = await dir.getFileHandle(key, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (error) {
        await Promise.resolve(writable.abort?.()).catch(() => {});
        throw error;
      }
    },
    async get(key) {
      try {
        const handle = await dir.getFileHandle(key);
        return await handle.getFile();
      } catch (error) {
        if (error?.name === "NotFoundError") return null;
        throw error;
      }
    },
    async delete(key) {
      try {
        await dir.removeEntry(key);
      } catch (error) {
        if (error?.name !== "NotFoundError") throw error;
      }
    },
    async clear() {
      if (typeof dir.entries === "function") {
        for await (const [name] of dir.entries()) {
          if (typeof name === "string") await dir.removeEntry(name);
        }
        return;
      }
      if (typeof dir.keys === "function") {
        for await (const name of dir.keys()) await dir.removeEntry(name);
      }
    },
  };
}

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(t("falló la consulta a IndexedDB")));
  });
}

export function createIdbAdapter(db, storeName = STORE_NAME) {
  const store = (mode) => db.transaction(storeName, mode).objectStore(storeName);
  return {
    kind: "idb",
    async put(key, blob) {
      await idbRequest(store("readwrite").put(blob, key));
    },
    async get(key) {
      return (await idbRequest(store("readonly").get(key))) ?? null;
    },
    async delete(key) {
      await idbRequest(store("readwrite").delete(key));
    },
    async clear() {
      await idbRequest(store("readwrite").clear());
    },
  };
}

export function openOpfsStorage(env) {
  return env.navigator.storage.getDirectory().then(async (root) => {
    const dir = await root.getDirectoryHandle(OPFS_DIR, { create: true });
    return createOpfsAdapter(dir);
  });
}

export function openIdbStorage(env) {
  return new Promise((resolve, reject) => {
    const factory = env.indexedDB;
    if (!factory) {
      reject(new Error(t("IndexedDB no está disponible")));
      return;
    }
    let request;
    try {
      request = factory.open(DB_NAME, 1);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onerror = () => reject(request.error ?? new Error(t("no se pudo abrir IndexedDB")));
    request.onsuccess = () => resolve(createIdbAdapter(request.result, STORE_NAME));
  });
}

export async function openWebStorage(env = globalThis, capabilities = detectCapabilities(env)) {
  const kind = selectStorageKind(capabilities);
  if (kind === "memory") return createMemoryStorage();
  if (kind === "opfs") {
    try {
      return await openOpfsStorage(env);
    } catch {
      if (!capabilities.indexedDB) return createMemoryStorage();
    }
  }
  if (capabilities.indexedDB) {
    try {
      return await openIdbStorage(env);
    } catch {
      return createMemoryStorage();
    }
  }
  return createMemoryStorage();
}
