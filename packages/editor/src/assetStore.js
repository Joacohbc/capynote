// Resolves chip staged names to bytes and blob URLs. Existing archive assets are read through
// core.assetBytes by entry index; newly staged assets are read through NoteHost.readAsset.
// Blob URLs are revoked on dispose; bytes are never encoded as base64 or JSON.
import { mimeFor } from "@/media.js";

export function createAssetStore({ core, host, sourceBytes = null, openedAssets = [] }) {
  const records = new Map();
  const urls = new Map();
  let memorySeq = 0;

  function addLoadedAssets(assets = openedAssets) {
    for (const asset of assets ?? []) {
      const stagedName = `load-${asset.index}-${asset.name}`;
      records.set(stagedName, {
        kind: "archive",
        index: asset.index,
        name: asset.name,
        archivePath: asset.path,
        sizeBytes: Number(asset.sizeBytes) || 0,
      });
    }
  }

  function lookup() {
    const map = new Map();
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

  function addStaged({ stagedName, assetName, sizeBytes }) {
    if (!stagedName) return null;
    records.set(stagedName, { kind: "host", name: assetName, sizeBytes: Number(sizeBytes) || 0 });
    return stagedName;
  }

  function addMemory(name, bytes) {
    memorySeq += 1;
    const stagedName = `jump-${memorySeq}-${name}`;
    records.set(stagedName, {
      kind: "memory",
      name,
      archivePath: `assets/${name}`,
      bytes,
      sizeBytes: bytes.byteLength,
    });
    return stagedName;
  }

  async function bytesOf(stagedName) {
    const record = records.get(stagedName);
    if (!record) throw new Error(`no se encontró el adjunto ${stagedName}`);
    if (record.kind === "memory") return record.bytes;
    if (record.kind === "archive") return core.assetBytes(sourceBytes, record.index);
    return host.bytes.readAsset(stagedName);
  }

  async function headOf(stagedName, maxBytes = 65536) {
    const record = records.get(stagedName);
    if (!record) throw new Error(`no se encontró el adjunto ${stagedName}`);
    if (record.kind === "host" && typeof host.bytes.headOf === "function") {
      return host.bytes.headOf(stagedName, maxBytes);
    }
    const bytes = await headBytesOfArchiveOrMemory(record, stagedName);
    return bytes.subarray(0, maxBytes);
  }

  async function headBytesOfArchiveOrMemory(record, stagedName) {
    if (record.kind === "memory") return record.bytes;
    if (record.kind === "archive") return core.assetBytes(sourceBytes, record.index);
    return bytesOf(stagedName);
  }

  async function urlFor(stagedName) {
    if (urls.has(stagedName)) return urls.get(stagedName);
    const pending = (async () => {
      const record = records.get(stagedName);
      if (record?.kind === "host" && typeof host.bytes.urlFor === "function") {
        const url = await host.bytes.urlFor(stagedName);
        if (url) return url;
      }
      const bytes = await bytesOf(stagedName);
      const blob = new Blob([bytes], { type: mimeFor(record?.name ?? stagedName) });
      return URL.createObjectURL(blob);
    })().catch((error) => {
      urls.delete(stagedName);
      throw error;
    });
    urls.set(stagedName, pending);
    return pending;
  }

  // Maps an editor staged name to the plain file name the host keeps in its staging folder:
  // host-staged assets keep their opaque stagedName, archive/jumped assets use their plain name.
  function stagedNameFor(stagedName) {
    const record = records.get(stagedName);
    if (!record) return stagedName;
    return record.kind === "host" ? stagedName : record.name;
  }

  function dispose() {
    for (const pending of urls.values()) {
      pending.then((url) => URL.revokeObjectURL(url)).catch(() => {});
    }
    urls.clear();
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
    urlFor,
    dispose,
    recordOf: (stagedName) => records.get(stagedName) ?? null,
  };
}
