// Staging and draft storage for the web host: OPFS when available, IndexedDB fallback, and an
// in-memory adapter for file://, tests and browsers without persistent storage. Never network.
import { t } from "carpinote-editor";
import { detectCapabilities } from "@/lib/capabilities.ts";
import type { Capabilities } from "@/lib/capabilities.ts";
import type { WebEnv } from "@/lib/env.ts";

// Named after capynote, the first name of the app, so old browsers do not keep files nobody deletes.
const OPFS_DIR = "capynote-staging";
const DB_NAME = "capynote";
const STORE_NAME = "staging";

export type StorageKind = "memory" | "opfs" | "idb";

export interface WebStorage {
  kind: StorageKind;
  put(key: string, blob: Blob): Promise<void>;
  get(key: string): Promise<Blob | null>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export function selectStorageKind(capabilities?: Partial<Capabilities> | null): StorageKind {
  if (capabilities?.isFile) return "memory";
  if (capabilities?.opfs) return "opfs";
  if (capabilities?.indexedDB) return "idb";
  return "memory";
}

export function createMemoryStorage(): WebStorage {
  const map = new Map<string, Blob>();
  return {
    kind: "memory",
    async put(key: string, blob: Blob) { map.set(key, blob); },
    async get(key: string) { return map.get(key) ?? null; },
    async delete(key: string) { map.delete(key); },
    async clear() { map.clear(); },
  };
}

export function createOpfsAdapter(dir: FileSystemDirectoryHandle): WebStorage {
  return {
    kind: "opfs",
    async put(key: string, blob: Blob) {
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
    async get(key: string) {
      try {
        const handle = await dir.getFileHandle(key);
        return await handle.getFile();
      } catch (error) {
        if ((error as { name?: unknown } | null | undefined)?.name === "NotFoundError") return null;
        throw error;
      }
    },
    async delete(key: string) {
      try {
        await dir.removeEntry(key);
      } catch (error) {
        if ((error as { name?: unknown } | null | undefined)?.name !== "NotFoundError") throw error;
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

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(t("falló la consulta a IndexedDB")));
  });
}

export function createIdbAdapter(db: IDBDatabase, storeName: string = STORE_NAME): WebStorage {
  const store = (mode: IDBTransactionMode) => db.transaction(storeName, mode).objectStore(storeName);
  return {
    kind: "idb",
    async put(key: string, blob: Blob) {
      await idbRequest(store("readwrite").put(blob, key));
    },
    async get(key: string) {
      return (await idbRequest<Blob | undefined>(store("readonly").get(key))) ?? null;
    },
    async delete(key: string) {
      await idbRequest(store("readwrite").delete(key));
    },
    async clear() {
      await idbRequest(store("readwrite").clear());
    },
  };
}

export function openOpfsStorage(env: WebEnv): Promise<WebStorage> {
  return (env as { navigator: { storage: { getDirectory(): Promise<FileSystemDirectoryHandle> } } }).navigator.storage.getDirectory().then(async (root) => {
    const dir = await root.getDirectoryHandle(OPFS_DIR, { create: true });
    return createOpfsAdapter(dir);
  });
}

export function openIdbStorage(env: WebEnv): Promise<WebStorage> {
  return new Promise<WebStorage>((resolve, reject) => {
    const factory = env.indexedDB;
    if (!factory) {
      reject(new Error(t("IndexedDB no está disponible")));
      return;
    }
    let request: IDBOpenDBRequest;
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

export async function openWebStorage(
  env: WebEnv = globalThis,
  capabilities: Capabilities = detectCapabilities(env),
): Promise<WebStorage> {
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
