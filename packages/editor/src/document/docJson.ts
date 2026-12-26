// `doc.json` v3/v4 and `meta.json` (.docs/format.md).
// Unknown block fields survive (kept in `extra`) so newer readers never lose data.
import { limits as coreLimits } from "@/core.ts";
import { computeAssetPlan } from "@/document/assetPlan.ts";
import { hasMedia, isTextBlockType, makeBlockId } from "@/document/blocks.ts";
import { sanitizeAssetName } from "@/document/fileNames.ts";
import { mediaOf } from "@/document/formatLimits.ts";
import { isChip, makeImageChip, normalizeRuns } from "@/document/runs.ts";
import { normalizeColumnWidths } from "@/document/tableWidths.ts";
import type { AssetPlan } from "@/document/assetPlan.ts";
import type { AssetLookup, AssociatedFile, Block, ChipImage, ColumnWidths, Fields, NoteDoc, Run, RunInput, RunList, TableBlock } from "@/document/model.ts";

function versionOf(value: unknown): number {
  const limits = coreLimits();
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return limits.formatVersion; }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return limits.formatVersion;
  if (!Object.prototype.hasOwnProperty.call(parsed, "version")) return limits.formatVersion;
  const { version } = parsed as Fields;
  if (typeof version === "number" && Number.isInteger(version) && version >= 0) return version;
  return limits.maxDocJsonVersion + 1;
}

/** A note written by a newer editor opens read-only so capy never drops its fields. */
export function isReadOnlyVersion(docJson: unknown, meta?: unknown) {
  const limits = coreLimits();
  return versionOf(docJson) > limits.maxDocJsonVersion || versionOf(meta) > limits.maxDocJsonVersion;
}

/** Parses meta.json received as a raw string; anything that is not a JSON object becomes {}. */
export function parseMetaJson(value: unknown): Fields {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return {}; }
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Fields : {};
}

/** Media chips (video/audio) are a v4 feature and stay stamped as v4 even if v5 is opened later. */
export const MEDIA_DOC_VERSION = 4;

const KNOWN_BLOCK_KEYS = new Set(["id", "type", "level", "indent", "checked", "children", "runs", "rows", "extra"]);
const KNOWN_CHIP_KEYS = new Set(["type", "id", "archivePath", "assetName", "caption", "width", "height", "sizeBytes", "media", "files"]);

const isValidTableColWidths = (value: unknown): value is ColumnWidths =>
  Array.isArray(value) && value.every((width) => width === null || (typeof width === "number" && Number.isFinite(width) && width > 0));
const isValidCellWrap = (value: unknown): value is "wrap" | "truncate" => value === "wrap" || value === "truncate";

/** Block of a parsed `doc.json`; only `type` and `id` are trusted to be text. */
interface RawBlock extends Fields {
  type?: string;
  id?: string;
}

/** Chip of a parsed `doc.json`, with the values that another editor wrote. */
interface RawChip extends Fields, Partial<Omit<ChipImage, "files" | "extra">> {
  type?: string;
  id?: unknown;
  archivePath?: string;
  files?: unknown;
}

function isKnownTableField(raw: RawBlock, key: string, value: unknown) {
  if (raw.type !== "table") return false;
  if (key === "colWidths") return isValidTableColWidths(value);
  if (key === "cellWrap") return isValidCellWrap(value);
  return false;
}

function extraFields(raw: RawBlock): { extra?: Fields } {
  const out: Fields = {};
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (KNOWN_BLOCK_KEYS.has(key) || isKnownTableField(raw, key, value)) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? { extra: out } : {};
}

function tableLayoutFields(raw: RawBlock) {
  const out: Pick<TableBlock, "colWidths" | "cellWrap"> = {};
  if (isValidTableColWidths(raw.colWidths)) out.colWidths = normalizeColumnWidths(raw.colWidths);
  if (isValidCellWrap(raw.cellWrap)) out.cellWrap = raw.cellWrap;
  return out;
}

export function chipExtraFields(raw: Fields | null | undefined): Fields | undefined {
  const out: Fields = {};
  for (const [key, value] of Object.entries(raw ?? {})) if (!KNOWN_CHIP_KEYS.has(key)) out[key] = value;
  return Object.keys(out).length ? out : undefined;
}

function serializeNodeFile(file: AssociatedFile, exportName: string | null | undefined): Fields {
  const { stagedName: _stagedName, stagedSize: _stagedSize, ...rest } = file;
  if (!exportName) return rest;
  const fallbackName = exportName.replace(/^\d{2}-/, "");
  return {
    ...rest,
    archivePath: `assets/${exportName}`,
    assetName: file.assetName || fallbackName,
  };
}

function serializeNodes(list: RunList, assetPlan: ReadonlyMap<string, AssetPlan>) {
  return normalizeRuns(list).map(n => {
    if (!isChip(n)) return n;
    const plan = assetPlan.get(n.id);
    const exportName = plan?.main || sanitizeAssetName(n.image.assetName || "image.png");
    const files = (n.image.files ?? []).map((file, index) => {
      const fileExport = plan?.files?.[index]?.exportName;
      return serializeNodeFile(file, fileExport);
    });
    const out: Fields = {
      ...(n.image.extra ?? {}),
      type: "chip",
      id: n.id,
      archivePath: `assets/${exportName}`,
      assetName: n.image.assetName || exportName,
      caption: n.image.caption || "",
      width: n.image.width || 640,
      height: n.image.height || 400,
      sizeBytes: n.image.sizeBytes || 0,
    };
    if (n.image.media && n.image.media !== "image") out.media = n.image.media;
    else delete out.media;
    if (files.length) out.files = files;
    else delete out.files;
    return out;
  });
}

export function serializeDocJson(doc: Partial<NoteDoc> | null | undefined) {
  const assetPlan = computeAssetPlan(doc?.blocks ?? []);
  const blocks = (doc?.blocks ?? []).map(b => {
    if (b.type === "table") {
      return {
        ...b.extra,
        id: b.id,
        type: "table",
        rows: (b.rows ?? []).map(row => row.map(cell => serializeNodes(cell, assetPlan))),
        ...(Array.isArray(b.colWidths) ? { colWidths: normalizeColumnWidths(b.colWidths) } : {}),
        ...(b.cellWrap === "wrap" || b.cellWrap === "truncate" ? { cellWrap: b.cellWrap } : {}),
      };
    }
    if (b.type === "divider") return { ...b.extra, id: b.id, type: "divider" };
    return {
      ...b.extra,
      id: b.id,
      type: b.type,
      ...(b.level ? { level: b.level } : {}),
      ...(b.indent ? { indent: b.indent } : {}),
      ...(b.type === "check" ? { checked: Boolean(b.checked) } : {}),
      children: serializeNodes(b.children, assetPlan),
    };
  });
  const limits = coreLimits();
  const version = hasMedia(doc?.blocks ?? []) ? MEDIA_DOC_VERSION : limits.formatVersion;
  return JSON.stringify({ version, title: doc?.title || "Untitled Note", blocks }, null, 2);
}

/** Visits every chip of a parsed `doc.json`, before hydration. */
export function forEachRawChip(rawBlocks: unknown, fn: (chip: RawChip) => void) {
  const visit = (raw: RawChip | null | undefined) => { if (raw?.type === "chip" || raw?.type === "image") fn(raw); };
  const visitList = (list: unknown) => { if (Array.isArray(list)) list.forEach((raw) => visit(raw)); };
  for (const raw of Array.isArray(rawBlocks) ? rawBlocks : []) {
    visit(raw);
    if (raw?.type === "table" && Array.isArray(raw.rows)) {
      for (const row of raw.rows) if (Array.isArray(row)) row.forEach((cell) => visitList(cell));
    } else {
      visitList(raw?.children ?? raw?.runs);
    }
  }
}

function collectChipPaths(rawBlocks: unknown) {
  const paths = new Set<string>();
  forEachRawChip(rawBlocks, ({ archivePath }) => {
    if (typeof archivePath === "string" && archivePath) paths.add(archivePath);
  });
  return paths;
}

/** Paths that are the image of some chip, which an associated file cannot take. */
interface FileBudget {
  chipPaths: Set<string>;
}

function hydrateFiles(rawFiles: unknown, assetLookup: AssetLookup | null | undefined, budget: FileBudget): AssociatedFile[] | undefined {
  if (!Array.isArray(rawFiles) || !rawFiles.length) return undefined;
  const files: AssociatedFile[] = [];
  const seenInChip = new Set<string>();
  for (const raw of rawFiles as (AssociatedFile | null)[]) {
    if (!raw || typeof raw !== "object") continue;
    const { archivePath: rawPath, assetName: rawName, stagedName: _drop, ...rest } = raw;
    const meta = assetLookup?.get(rawPath ?? "") ?? assetLookup?.get(rawName ?? "");
    const archivePath = rawPath || (meta?.assetName ? `assets/${meta.assetName}` : "");
    if (!archivePath) continue;
    if (budget.chipPaths.has(archivePath) || seenInChip.has(archivePath)) continue;
    const assetName = rawName || meta?.assetName || archivePath.split("/").pop() || "file";
    files.push({
      archivePath,
      assetName,
      ...(meta?.stagedName ? { stagedName: meta.stagedName, stagedSize: Number(meta.sizeBytes) || 0 } : {}),
      ...rest,
    });
    seenInChip.add(archivePath);
  }
  return files.length ? files : undefined;
}

function hydrateNodes(rawList: unknown, assetLookup: AssetLookup | null | undefined, budget: FileBudget): Run[] {
  const out: RunInput[] = [];
  for (const raw of (Array.isArray(rawList) ? rawList : []) as (RawChip | null)[]) {
    if (!raw) continue;
    if (raw.type !== "chip") {
      // `normalizeRuns` leaves out what has no text.
      out.push(raw as RunInput);
      continue;
    }
    const meta = assetLookup?.get(raw.archivePath ?? "") ?? assetLookup?.get(raw.assetName ?? "");
    if (!meta) continue;
    const chip = makeImageChip({
      ...meta,
      media: raw.media || mediaOf(raw.archivePath || meta.assetName),
      width: meta.width || raw.width,
      height: meta.height || raw.height,
      sizeBytes: meta.sizeBytes || raw.sizeBytes,
      files: hydrateFiles(raw.files, assetLookup, budget),
      extra: chipExtraFields(raw),
    }, raw.caption);
    if (raw.id) chip.id = String(raw.id);
    chip.image.assetName = raw.assetName || meta.assetName || chip.image.assetName;
    out.push(chip);
  }
  return normalizeRuns(out);
}

export function hydrateDocJson(source: unknown, assetLookup?: AssetLookup | null): NoteDoc {
  let parsed = source as Fields | null | undefined;
  if (typeof source === "string") {
    try { parsed = JSON.parse(source); } catch { parsed = null; }
  }
  const rawBlocks: (RawBlock | null)[] = Array.isArray(parsed?.blocks) ? parsed.blocks : [];
  const blocks: Block[] = [];
  const budget = { chipPaths: collectChipPaths(rawBlocks) };

  for (const raw of rawBlocks) {
    if (!raw) continue;
    if (raw.type === "image") {
      const chips = hydrateNodes([{ ...raw, type: "chip" }], assetLookup, budget);
      if (chips.length) blocks.push({ id: raw.id || makeBlockId(), type: "paragraph", children: chips });
      continue;
    }
    if (raw.type === "table" && Array.isArray(raw.rows)) {
      const rows = raw.rows.map(row =>
        (Array.isArray(row) ? row : []).map(cell => hydrateNodes(cell, assetLookup, budget)),
      );
      if (rows.length) blocks.push({ id: raw.id || makeBlockId(), type: "table", rows, ...tableLayoutFields(raw), ...extraFields(raw) });
      continue;
    }
    if (raw.type === "divider") {
      blocks.push({ id: raw.id || makeBlockId(), type: "divider", ...extraFields(raw) });
      continue;
    }
    if (isTextBlockType(raw.type)) {
      blocks.push({
        id: raw.id || makeBlockId(),
        type: raw.type,
        ...(raw.level ? { level: Math.max(1, Math.min(6, Number(raw.level))) } : {}),
        ...(raw.indent ? { indent: Math.max(0, Math.min(4, Number(raw.indent))) } : {}),
        ...(raw.type === "check" ? { checked: Boolean(raw.checked) } : {}),
        children: hydrateNodes(raw.children ?? raw.runs, assetLookup, budget),
        ...extraFields(raw),
      });
    }
  }

  if (!blocks.length) blocks.push({ id: makeBlockId(), type: "paragraph", children: [] });
  return {
    title: String(parsed?.title || "").trim() || "Untitled Note",
    blocks,
  };
}

export function serializeSnapshot(doc: Partial<NoteDoc> | null | undefined) {
  const norm = (doc?.blocks ?? []).map(b => {
    if (b.type === "table") return { t: "tb", r: b.rows };
    if (b.type === "divider") return { t: "d" };
    return { t: b.type, l: b.level || 0, in: b.indent || 0, ch: Boolean(b.checked), r: b.children };
  });
  return JSON.stringify({ title: doc?.title || "", blocks: norm });
}
