// Pure payload builders for saving and history checkpoints. They mirror capy's `payloadOf`:
// document text, asset plan and deduplicated staged/export pairs. Binaries are resolved by the
// caller through core-wasm/NoteHost and never cross JSON.
import { computeAssetPlan, hasMedia, listImageChips, serializeDocJson, serializeToMarkdown } from "@/doc.js";

/** Deduplicated assets in document order, keeping a chip and its associated files together. */
export function collectPayloadAssets(doc) {
  const plan = computeAssetPlan(doc?.blocks ?? []);
  const seen = new Set();
  const seenStaged = new Set();
  const assets = [];
  const addAsset = (stagedName, exportName) => {
    if (!stagedName || !exportName || seen.has(exportName) || seenStaged.has(stagedName)) return;
    seen.add(exportName);
    seenStaged.add(stagedName);
    assets.push({ stagedName, exportName });
  };
  for (const chip of listImageChips(doc?.blocks ?? [])) {
    const chipPlan = plan.get(chip.id);
    addAsset(chip.image.stagedName, chipPlan?.main);
    for (const [index, file] of (chip.image.files ?? []).entries()) {
      addAsset(file.stagedName, chipPlan?.files?.[index]?.exportName);
    }
  }
  return assets;
}

/** Payload text fields plus the asset name plan; the caller appends the binary bytes. */
export function buildPayload(doc, { meta = {}, sourceVersion, limits } = {}) {
  const assets = collectPayloadAssets(doc);
  const hasMediaChips = hasMedia(doc?.blocks ?? []);
  const version = hasMediaChips ? Math.max(Number(meta.version) || 0, limits.maxDocJsonVersion) : meta.version;
  const payloadMeta = version ? { ...meta, version } : meta;
  return {
    markdown: serializeToMarkdown(doc, { imagePathPrefix: "assets/" }),
    docJson: serializeDocJson(doc),
    meta: JSON.stringify(payloadMeta ?? {}),
    title: doc?.title ?? "",
    sourceVersion,
    assets,
  };
}

/** Input for core.pack: small metadata plus export names in the same order as the asset bytes. */
export function packInputOf(payload, clockMs) {
  return {
    markdown: payload.markdown,
    docJson: payload.docJson,
    meta: payload.meta,
    title: payload.title,
    sourceVersion: payload.sourceVersion,
    clockMs,
    assets: payload.assets.map((asset) => ({ exportName: asset.exportName })),
  };
}

export function checkpointRequestOf(doc, { meta = {}, sourceVersion, limits, message, clockMs = null } = {}) {
  const payload = buildPayload(doc, { meta, sourceVersion, limits });
  return {
    markdown: payload.markdown,
    docJson: payload.docJson,
    meta: payload.meta,
    title: payload.title,
    message: message || "Edit",
    assets: payload.assets,
    clockMs,
  };
}
