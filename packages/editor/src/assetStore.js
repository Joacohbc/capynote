// Resolves chip staged names to bytes and blob URLs. Existing archive assets are read through
// core.assetBytes by entry index; newly staged assets are read through NoteHost.readAsset.
// Blob URLs are revoked on dispose; bytes are never encoded as base64 or JSON.
import { mimeFor } from "@/media.js";

export function safeStagedComponent(name) {
  const cleaned = String(name ?? "")
    .replace(/[^A-Za-z0-9._-]/gu, "_")
    .replace(/[. ]+$/g, "");
  return cleaned || "asset";
}

export function archiveStagedName(index, name) {
  return `load-${index}-${safeStagedComponent(name)}`;
}

/**
 * Decodes an SVG ahead of its first display: WebKitGTK paints an image whose embedded fonts are
 * still loading without its text, and does not paint it again when they arrive.
 */
async function preloadSvg(url) {
  const image = globalThis.document?.createElement("img");
  if (typeof image?.decode !== "function") return null;
  image.src = url;
  await image.decode().catch(() => {});
  return image;
}

export function createAssetStore({ core, host, sourceBytes = null, openedAssets = [] }) {
  const records = new Map();
  const urls = new Map();
  // Kept so that the engine does not drop the decoded image before it is displayed.
  const preloaded = [];
  let memorySeq = 0;

  function addLoadedAssets(assets = openedAssets) {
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
    records.set(stagedName, {
      kind: "host",
      stagedName,
      name: assetName,
      archivePath: `assets/${assetName}`,
      sizeBytes: Number(sizeBytes) || 0,
    });
    return stagedName;
  }

  function addMemory(name, bytes, hostStagedName = null) {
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

  async function createUrl(stagedName, name) {
    if (records.get(stagedName)?.kind === "host" && typeof host.bytes.urlFor === "function") {
      const url = await host.bytes.urlFor(stagedName);
      if (url) return url;
    }
    return URL.createObjectURL(new Blob([await bytesOf(stagedName)], { type: mimeFor(name) }));
  }

  async function urlFor(stagedName) {
    if (urls.has(stagedName)) return urls.get(stagedName);
    const pending = (async () => {
      const name = records.get(stagedName)?.name ?? stagedName;
      const url = await createUrl(stagedName, name);
      if (mimeFor(name) === "image/svg+xml") preloaded.push(await preloadSvg(url));
      return url;
    })().catch((error) => {
      urls.delete(stagedName);
      throw error;
    });
    urls.set(stagedName, pending);
    return pending;
  }

  // Maps an editor staged name to the immutable file name the host keeps in its staging folder.
  // Archive assets use `load-<entry>-<safe>`, jumped assets keep the host's fresh stagedName and
  // pasted assets keep their opaque stagedName; a bare archive name would collide after a jump.
  function stagedNameFor(stagedName) {
    const record = records.get(stagedName);
    if (!record) return stagedName;
    if (record.kind === "archive") return record.stagedName;
    if (record.kind === "memory") return record.hostStagedName ?? record.stagedName;
    return stagedName;
  }

  function resolveArchive({ index, assetName, archivePath }) {
    for (const [stagedName, record] of records) {
      if (record.kind !== "archive") continue;
      if (record.index !== Number(index)) continue;
      if (record.name !== assetName) continue;
      if (archivePath && record.archivePath !== archivePath) continue;
      return { stagedName, record };
    }
    return null;
  }

  function dispose() {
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
    recordOf: (stagedName) => records.get(stagedName) ?? null,
  };
}
