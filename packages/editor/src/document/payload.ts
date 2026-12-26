// Pure payload builders for saving and history checkpoints. They mirror capy's `payloadOf`:
// document text, asset plan and deduplicated staged/export pairs. Binaries are resolved by the
// caller through core-wasm/NoteHost and never cross JSON.
import type { Limits, PackInput } from "carpinote-core-wasm";
import { computeAssetPlan } from "@/document/assetPlan.ts";
import { hasMedia, listImageChips } from "@/document/blocks.ts";
import { MEDIA_DOC_VERSION, serializeDocJson } from "@/document/docJson.ts";
import { serializeToMarkdown } from "@/document/markdown.ts";
import type { NoteExportRequest } from "@/host.ts";
import type { AssociatedFile, Fields, NoteDoc } from "@/document/model.ts";

interface PayloadAsset {
  stagedName: string;
  exportName: string;
}

interface Payload {
  markdown: string;
  docJson: string;
  meta: string;
  title: string;
  sourceVersion: number;
  assets: PayloadAsset[];
}

interface DraftPayload extends Omit<Payload, "sourceVersion"> {
  sourceVersion: number | undefined;
}

interface BuildPayloadOptions {
  meta?: Fields;
  sourceVersion: number;
  limits?: Limits;
}

interface PartialBuildPayloadOptions {
  meta?: Fields;
  sourceVersion?: number;
  limits?: Limits;
}

interface CheckpointOptions extends PartialBuildPayloadOptions {
  message?: string;
  clockMs?: number | null;
}

interface CheckpointPayload {
  markdown: string;
  docJson: string;
  meta: string;
  title: string;
  message: string;
  clockMs: number | null;
  assets: PayloadAsset[];
}

/** Deduplicated assets in document order, keeping a chip and its associated files together. */
export function collectPayloadAssets(doc: Partial<NoteDoc> | null | undefined, keepFile: (file: AssociatedFile) => boolean = () => true): PayloadAsset[] {
  const plan = computeAssetPlan(doc?.blocks ?? []);
  const seen = new Set<string>();
  const seenStaged = new Set<string>();
  const assets: PayloadAsset[] = [];
  const addAsset = (stagedName: string | null | undefined, exportName: string | null | undefined): void => {
    if (!stagedName || !exportName || seen.has(exportName) || seenStaged.has(stagedName)) return;
    seen.add(exportName);
    seenStaged.add(stagedName);
    assets.push({ stagedName, exportName });
  };
  for (const chip of listImageChips(doc?.blocks ?? [])) {
    const chipPlan = plan.get(chip.id);
    addAsset(chip.image.stagedName, chipPlan?.main);
    for (const [index, file] of (chip.image.files ?? []).entries()) {
      if (!keepFile(file)) continue;
      addAsset(file.stagedName, chipPlan?.files?.[index]?.exportName);
    }
  }
  return assets;
}

/** Payload text fields plus the asset name plan; the caller appends the binary bytes. */
export function buildPayload(doc: Partial<NoteDoc> | null | undefined, options: BuildPayloadOptions): Payload;
export function buildPayload(doc: Partial<NoteDoc> | null | undefined, options?: PartialBuildPayloadOptions): DraftPayload;
export function buildPayload(doc: Partial<NoteDoc> | null | undefined, { meta = {}, sourceVersion, limits }: PartialBuildPayloadOptions = {}): DraftPayload {
  const assets = collectPayloadAssets(doc);
  const hasMediaChips = hasMedia(doc?.blocks ?? []);
  const version = hasMediaChips ? MEDIA_DOC_VERSION : meta.version;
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

/**
 * Content to copy as an export. The original of an edited image stays out: the export shows what
 * the note shows, and the original can hold what was pixelated or cropped.
 */
export function exportRequestOf(doc: NoteDoc, assetPrefix: string): NoteExportRequest {
  return {
    title: doc.title,
    markdown: serializeToMarkdown(doc, { imagePathPrefix: assetPrefix }).trimEnd(),
    assetPrefix,
    assets: collectPayloadAssets(doc, (file) => file.role !== "original"),
  };
}

/** Content of the zip export: only the final version of each attachment, without sources or originals. */
export function zipExportOf(doc: NoteDoc): { markdown: string; assets: PayloadAsset[] } {
  return { markdown: serializeToMarkdown(doc), assets: collectPayloadAssets(doc, () => false) };
}

/** Input for core.pack: small metadata plus export names in the same order as the asset bytes. */
export function packInputOf(payload: Payload, clockMs: number): PackInput {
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

export function checkpointRequestOf(doc: Partial<NoteDoc> | null | undefined, { meta = {}, sourceVersion, limits, message, clockMs = null }: CheckpointOptions = {}): CheckpointPayload {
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
