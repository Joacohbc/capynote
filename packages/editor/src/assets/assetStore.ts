// Resolves chip staged names to bytes and blob URLs. Existing archive assets are read through
// core.assetBytes by entry index; newly staged assets are read through NoteHost.readAsset.
// Blob URLs are revoked on dispose; bytes are never encoded as base64 or JSON.
import type { ArchiveAsset } from "carpinote-core-wasm";
import type { Core } from "@/core.ts";
import type { NoteHost } from "@/host.ts";
import type { ChipImage } from "@/document/model.ts";
import { mimeFor } from "@/assets/media.ts";

interface ArchiveRecord {
  kind: "archive";
  stagedName: string;
  index: number;
  name: string;
  archivePath: string;
  sizeBytes: number;
}

interface MemoryRecord {
  kind: "memory";
  stagedName: string;
  hostStagedName: string | null;
  name: string;
  archivePath: string;
  bytes: Uint8Array;
  sizeBytes: number;
}

interface HostRecord {
  kind: "host";
  stagedName: string;
  name: string;
  archivePath: string;
  sizeBytes: number;
}

type AssetRecord = ArchiveRecord | MemoryRecord | HostRecord;

interface AssetStoreOptions {
  core: Pick<Core, "assetBytes">;
  host: Pick<NoteHost, "bytes">;
  sourceBytes?: Uint8Array | null;
  openedAssets?: readonly ArchiveAsset[];
}

export function safeStagedComponent(name: unknown): string {
  const cleaned = String(name ?? "")
    .replace(/[^A-Za-z0-9._-]/gu, "_")
    .replace(/[. ]+$/g, "");
  return cleaned || "asset";
}

export function archiveStagedName(index: number, name: unknown): string {
  return `load-${index}-${safeStagedComponent(name)}`;
}

/**
 * Decodes an SVG ahead of its first display: WebKitGTK paints an image whose embedded fonts are
 * still loading without its text, and does not paint it again when they arrive.
 */
async function preloadSvg(url: string): Promise<HTMLImageElement | null> {
  const image = globalThis.document?.createElement("img");
  if (typeof image?.decode !== "function") return null;
  image.src = url;
  await image.decode().catch(() => {});
  return image;
}

export function createAssetStore({ core, host, sourceBytes = null, openedAssets = [] }: AssetStoreOptions) {
  const records = new Map<string, AssetRecord>();
  const urls = new Map<string, Promise<string>>();
  // Kept so that the engine does not drop the decoded image before it is displayed.
  const preloaded: (HTMLImageElement | null)[] = [];
  let memorySeq = 0;

  function addLoadedAssets(assets: readonly ArchiveAsset[] | null = openedAssets) {
    for (const asset of assets ?? []) {
      const stagedName = archiveStagedName(asset.index, asset.name);
      records.set(stagedName, {
        kind: "archive",
        stagedName,
        index: asset.index,
        name: asset.name,
        archivePath: asset.path,
        sizeBytes: Number(asset.sizeBytes) || 0,
      });
    }
  }

  function lookup(): Map<string, Partial<ChipImage>> {
    const map = new Map<string, Partial<ChipImage>>();
    for (const [stagedName, record] of records) {
      if (record.kind !== "archive" && record.kind !== "memory") continue;
      const entry = {
        assetName: record.name,
        stagedName,
        relPath: stagedName,
        width: 0,
        height: 0,
        sizeBytes: record.sizeBytes,
      };
      map.set(record.archivePath ?? `assets/${record.name}`, entry);
      map.set(record.name, entry);
    }
    return map;
  }

  function addStaged({ stagedName, assetName, sizeBytes }: { stagedName: string | null | undefined; assetName: string; sizeBytes?: number }): string | null {
    if (!stagedName) return null;
    records.set(stagedName, {
      kind: "host",
      stagedName,
      name: assetName,
      archivePath: `assets/${assetName}`,
      sizeBytes: Number(sizeBytes) || 0,
    });
    return stagedName;
  }

  function addMemory(name: string, bytes: Uint8Array, hostStagedName: string | null = null): string {
    memorySeq += 1;
    const stagedName = `jump-${memorySeq}-${name}`;
    records.set(stagedName, {
      kind: "memory",
      stagedName,
      hostStagedName: hostStagedName || null,
      name,
      archivePath: `assets/${name}`,
      bytes,
      sizeBytes: bytes.byteLength,
    });
    return stagedName;
  }

  async function bytesOf(stagedName: string): Promise<Uint8Array> {
    const record = records.get(stagedName);
    if (!record) throw new Error(`no se encontró el adjunto ${stagedName}`);
    if (record.kind === "memory") return record.bytes;
    if (record.kind === "archive") return core.assetBytes(sourceBytes as Uint8Array, record.index);
    return host.bytes.readAsset(stagedName);
  }

  async function headOf(stagedName: string, maxBytes: number = 65536): Promise<Uint8Array> {
    const record = records.get(stagedName);
    if (!record) throw new Error(`no se encontró el adjunto ${stagedName}`);
    if (record.kind === "host" && typeof host.bytes.headOf === "function") {
      return host.bytes.headOf(stagedName, maxBytes);
    }
    const bytes = await headBytesOfArchiveOrMemory(record, stagedName);
    return bytes.subarray(0, maxBytes);
  }

  async function headBytesOfArchiveOrMemory(record: AssetRecord, stagedName: string): Promise<Uint8Array> {
    if (record.kind === "memory") return record.bytes;
    if (record.kind === "archive") return core.assetBytes(sourceBytes as Uint8Array, record.index);
    return bytesOf(stagedName);
  }

  async function createUrl(stagedName: string, name: string): Promise<string> {
    if (records.get(stagedName)?.kind === "host" && typeof host.bytes.urlFor === "function") {
      const url = await host.bytes.urlFor(stagedName);
      if (url) return url;
    }
    return URL.createObjectURL(new Blob([await bytesOf(stagedName) as BlobPart], { type: mimeFor(name) }));
  }

  async function urlFor(stagedName: string): Promise<string> {
    if (urls.has(stagedName)) return urls.get(stagedName) as Promise<string>;
    const pending = (async () => {
      const name = records.get(stagedName)?.name ?? stagedName;
      const url = await createUrl(stagedName, name);
      if (mimeFor(name) === "image/svg+xml") preloaded.push(await preloadSvg(url));
      return url;
    })().catch((error: unknown) => {
      urls.delete(stagedName);
      throw error;
    });
    urls.set(stagedName, pending);
    return pending;
  }

  // Maps an editor staged name to the immutable file name the host keeps in its staging folder.
  // Archive assets use `load-<entry>-<safe>`, jumped assets keep the host's fresh stagedName and
  // pasted assets keep their opaque stagedName; a bare archive name would collide after a jump.
  function stagedNameFor(stagedName: string): string {
    const record = records.get(stagedName);
    if (!record) return stagedName;
    if (record.kind === "archive") return record.stagedName;
    if (record.kind === "memory") return record.hostStagedName ?? record.stagedName;
    return stagedName;
  }

  function resolveArchive({ index, assetName, archivePath }: { index: number; assetName: string; archivePath?: string | null }): { stagedName: string; record: ArchiveRecord } | null {
    for (const [stagedName, record] of records) {
      if (record.kind !== "archive") continue;
      if (record.index !== Number(index)) continue;
      if (record.name !== assetName) continue;
      if (archivePath && record.archivePath !== archivePath) continue;
      return { stagedName, record };
    }
    return null;
  }

  function dispose(): void {
    for (const pending of urls.values()) {
      pending.then((url) => URL.revokeObjectURL(url)).catch(() => {});
    }
    urls.clear();
    preloaded.length = 0;
  }

  addLoadedAssets(openedAssets);
  return {
    addLoadedAssets,
    lookup,
    addStaged,
    addMemory,
    bytesOf,
    headOf,
    stagedNameFor,
    resolveArchive,
    urlFor,
    dispose,
    recordOf: (stagedName: string) => records.get(stagedName) ?? null,
  };
}

export type AssetStore = ReturnType<typeof createAssetStore>;
