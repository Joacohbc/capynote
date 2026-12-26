// Runs of a block: text with marks and chips, addressed by character offset.
import { MEDIA_WORD, mediaOf } from "@/document/formatLimits.ts";
import { normalizeLinkTarget } from "@/document/links.ts";
import type { Chip, ChipImage, LinkChip, MarkKey, Marks, Name, Run, RunInput, RunList } from "@/document/model.ts";

export const CHIP_CHAR = "\uFFFC";

export const EMPTY_MARKS: Readonly<Marks> = Object.freeze({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  link: null,
});

const MARK_KEYS: MarkKey[] = ["bold", "italic", "underline", "strike", "code", "link"];

let nodeSeq = 0;

export function makeNodeId() {
  nodeSeq += 1;
  return `n-${Date.now().toString(36)}-${nodeSeq.toString(36)}`;
}

export function isChip(node: RunInput | null | undefined): node is Chip {
  return node?.type === "chip";
}

export function makeImageChip(meta: Partial<ChipImage>, caption = ""): Chip {
  const image: ChipImage = {
    assetName: meta.assetName || "image.png",
    stagedName: meta.stagedName,
    relPath: meta.relPath,
    caption: String(caption || meta.caption || ""),
    width: meta.width || 640,
    height: meta.height || 400,
    sizeBytes: meta.sizeBytes || 0,
    media: meta.media || mediaOf(meta.assetName || meta.stagedName),
  };
  if (Array.isArray(meta.files) && meta.files.length) image.files = meta.files.map((file) => ({ ...file }));
  if (meta.extra && Object.keys(meta.extra).length) image.extra = { ...meta.extra };
  return { type: "chip", id: makeNodeId(), text: CHIP_CHAR, image };
}

function cloneChip(node: Chip, freshId = false): Chip {
  const image = { ...node.image };
  if (Array.isArray(node.image?.files)) image.files = node.image.files.map((file) => ({ ...file }));
  if (node.image?.extra) image.extra = { ...node.image.extra };
  return { type: "chip", id: freshId || !node.id ? makeNodeId() : node.id, text: CHIP_CHAR, image };
}

export function normalizeMarks(marks: Partial<Marks> | null | undefined): Marks {
  const link = normalizeLinkTarget(marks?.link);
  const linkChip = link ? asLinkChip(marks?.linkChip) : null;
  return {
    bold: Boolean(marks?.bold),
    italic: Boolean(marks?.italic),
    underline: Boolean(marks?.underline),
    strike: Boolean(marks?.strike),
    // Code in Markdown has no address, which a chip must keep.
    code: Boolean(marks?.code) && !linkChip,
    link,
    ...(linkChip ? { linkChip } : {}),
  };
}

function asLinkChip(value: unknown): LinkChip | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as LinkChip : null;
}

export function marksEqual(a: Partial<Marks> | null | undefined, b: Partial<Marks> | null | undefined) {
  return (
    Boolean(a?.bold) === Boolean(b?.bold) &&
    Boolean(a?.italic) === Boolean(b?.italic) &&
    Boolean(a?.underline) === Boolean(b?.underline) &&
    Boolean(a?.strike) === Boolean(b?.strike) &&
    Boolean(a?.code) === Boolean(b?.code) &&
    (a?.link || null) === (b?.link || null)
  );
}

function stripChipChars(text: Name) {
  return String(text ?? "").split(CHIP_CHAR).join("");
}

export function normalizeRuns(runs: RunList): Run[] {
  const out: Run[] = [];
  for (const raw of runs ?? []) {
    if (!raw) continue;
    if (isChip(raw)) {
      if (!raw.image?.stagedName) continue;
      out.push(raw);
      continue;
    }
    if (typeof raw.text !== "string") continue;
    const m = normalizeMarks(raw);
    const text = stripChipChars(raw.text);
    const clean = m.linkChip ? text.replace(/\s+/g, " ") : text;
    if (!clean.length) continue;
    const prev = out[out.length - 1];
    if (prev && !isChip(prev) && !prev.linkChip && !m.linkChip && marksEqual(prev, m)) {
      prev.text += clean;
    } else {
      out.push({ type: "text", text: clean, ...m });
    }
  }
  return out;
}

export function runsLength(runs: RunList) {
  let len = 0;
  for (const r of runs ?? []) len += isChip(r) ? 1 : (r?.text?.length ?? 0);
  return len;
}

export function runsPlainText(runs: RunList) {
  return (runs ?? []).map(r => (isChip(r) ? CHIP_CHAR : r?.text || "")).join("");
}

export function chipLabel(node: Chip, ordinal: number | string) {
  const cap = node?.image?.caption;
  const word = MEDIA_WORD[node?.image?.media] ?? "Image";
  return cap ? `[${word} #${ordinal}: ${cap}]` : `[${word} #${ordinal}]`;
}

export function runsClipboardText(runs: RunList, ordinals?: ReadonlyMap<string, number>) {
  return (runs ?? []).map(r => (isChip(r) ? chipLabel(r, ordinals?.get(r.id) ?? "?") : r?.text || "")).join("");
}

export function getMarksAtOffset(runs: RunList, offset: number): Marks {
  const list = runs ?? [];
  if (!list.length) return { ...EMPTY_MARKS };
  const target = offset > 0 ? offset - 1 : 0;
  let pos = 0;
  let lastText: Partial<Marks> | null = null;
  for (const r of list) {
    const len = isChip(r) ? 1 : (r.text?.length ?? 0);
    if (target < pos + len) {
      if (!isChip(r)) return normalizeMarks(r);
      return lastText ? normalizeMarks(lastText) : { ...EMPTY_MARKS };
    }
    if (!isChip(r)) lastText = r;
    pos += len;
  }
  return lastText ? normalizeMarks(lastText) : { ...EMPTY_MARKS };
}

export function sliceRuns(runs: RunList, start: number, end: number): Run[] {
  const list = runs ?? [];
  const total = runsLength(list);
  const s = Math.max(0, Math.min(total, start));
  const e = Math.max(s, Math.min(total, end));
  if (s === e) return [];
  const out: Run[] = [];
  let pos = 0;
  for (const r of list) {
    if (isChip(r)) {
      if (pos >= s && pos < e) out.push(r);
      pos += 1;
      continue;
    }
    const len = r.text?.length ?? 0;
    const rEnd = pos + len;
    if (rEnd > s && pos < e) {
      const a = Math.max(0, s - pos);
      const b = Math.min(len, e - pos);
      if (b > a) {
        const { linkChip, ...marks } = normalizeMarks(r);
        out.push({ type: "text", text: r.text.slice(a, b), ...marks, ...(linkChip && b - a === len ? { linkChip } : {}) });
      }
    }
    pos = rEnd;
  }
  return normalizeRuns(out);
}

export function cloneRuns(runs: readonly Run[] | null | undefined, { freshChipIds = false } = {}): Run[] {
  return (runs ?? []).map(r => (isChip(r) ? cloneChip(r, freshChipIds) : { ...r }));
}

export function concatRuns(a: RunList, b: RunList) {
  return normalizeRuns([...(a ?? []), ...(b ?? [])]);
}

export function splitRunsAtOffset(runs: RunList, offset: number) {
  const total = runsLength(runs);
  const pos = Math.max(0, Math.min(total, offset));
  return {
    before: sliceRuns(runs, 0, pos),
    after: sliceRuns(runs, pos, total),
  };
}

export function insertNodesIntoRuns(runs: RunList, start: number, end: number, nodes: RunList) {
  const total = runsLength(runs);
  const s = Math.max(0, Math.min(total, start));
  const e = Math.max(s, Math.min(total, end));
  const middle = normalizeRuns(nodes ?? []);
  const next = normalizeRuns([...sliceRuns(runs, 0, s), ...middle, ...sliceRuns(runs, e, total)]);
  return { runs: next, caret: Math.min(runsLength(next), s + runsLength(middle)) };
}

export function insertTextIntoRuns(runs: RunList, start: number, end: number, text: string, marks: Partial<Marks> = EMPTY_MARKS) {
  const str = stripChipChars(text);
  return insertNodesIntoRuns(runs, start, end, str ? [{ type: "text", text: str, ...normalizeMarks(marks) }] : []);
}

export function deleteRangeFromRuns(runs: RunList, start: number, end: number) {
  return insertNodesIntoRuns(runs, start, end, []);
}

export function rangeHasMark(runs: RunList, start: number, end: number, markKey: MarkKey) {
  const texts = sliceRuns(runs, start, end).filter(r => !isChip(r));
  if (!texts.length) return false;
  return texts.every(r => (markKey === "link" ? Boolean(r.link) : Boolean(r[markKey])));
}

export function setMarkOnRange(runs: RunList, start: number, end: number, markKey: MarkKey, markValue: boolean | string | null) {
  const total = runsLength(runs);
  const s = Math.max(0, Math.min(total, start));
  const e = Math.max(s, Math.min(total, end));
  if (s === e || !MARK_KEYS.includes(markKey)) return normalizeRuns(runs);
  const mid = sliceRuns(runs, s, e).map(r => (isChip(r) ? r : { ...r, [markKey]: markValue }));
  return normalizeRuns([...sliceRuns(runs, 0, s), ...mid, ...sliceRuns(runs, e, total)]);
}

export function toggleMarkOnRange(runs: RunList, start: number, end: number, markKey: MarkKey, markValue: boolean | string = true) {
  const allHave = rangeHasMark(runs, start, end, markKey);
  const nextVal = allHave ? (markKey === "link" ? null : false) : markValue;
  return setMarkOnRange(runs, start, end, markKey, nextVal);
}

export function clearFormattingOnRange(runs: RunList, start: number, end: number) {
  const total = runsLength(runs);
  const s = Math.max(0, Math.min(total, start));
  const e = Math.max(s, Math.min(total, end));
  if (s === e) return normalizeRuns(runs);
  const mid = sliceRuns(runs, s, e).map((r): Run => (isChip(r) ? r : { type: "text", text: r.text, ...EMPTY_MARKS }));
  return normalizeRuns([...sliceRuns(runs, 0, s), ...mid, ...sliceRuns(runs, e, total)]);
}
