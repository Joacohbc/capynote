// Text helpers for notes (auto pairs and inline markdown).
import { CHIP_CHAR } from "@/document/runs.ts";

export const MULTI_CLICK_MS = 400;

const CLASS_SPACE = 0;
const CLASS_WORD = 1;
const CLASS_PUNCT = 2;
const CLASS_ATOM = 3;
const CLASS_NEWLINE = 4;

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

export const AUTO_PAIRS: Readonly<Record<string, string>> = Object.freeze({ "(": ")", "[": "]", "{": "}", '"': '"' });
const CLOSERS = new Set([")", "]", "}", '"']);

interface LineRange {
  start: number;
  end: number;
}

export function charClass(ch: string): number {
  if (ch === CHIP_CHAR) return CLASS_ATOM;
  if (ch === "\n") return CLASS_NEWLINE;
  if (/\s/.test(ch)) return CLASS_SPACE;
  if (WORD_CHAR_RE.test(ch)) return CLASS_WORD;
  return CLASS_PUNCT;
}

/** Ordered paste steps: confirm first, then record the undo snapshot, then mutate the DOM. */
export function planPaste({ needsConfirm = false, confirmed = true }: { needsConfirm?: boolean; confirmed?: boolean } = {}): string[] {
  const steps = needsConfirm ? ["confirm"] : [];
  if (needsConfirm && !confirmed) return steps;
  return [...steps, "record", "insert"];
}

export function wordLeft(text: string, pos: number): number {
  let i = Math.max(0, Math.min(text.length, pos));
  while (i > 0 && charClass(text[i - 1]) === CLASS_SPACE) i--;
  if (i === 0) return 0;
  const cls = charClass(text[i - 1]);
  if (cls === CLASS_ATOM || cls === CLASS_NEWLINE) return i - 1;
  while (i > 0 && charClass(text[i - 1]) === cls) i--;
  return i;
}

export function wordRight(text: string, pos: number): number {
  const n = text.length;
  let i = Math.max(0, Math.min(n, pos));
  while (i < n && charClass(text[i]) === CLASS_SPACE) i++;
  if (i >= n) return n;
  const cls = charClass(text[i]);
  if (cls === CLASS_ATOM || cls === CLASS_NEWLINE) return i + 1;
  while (i < n && charClass(text[i]) === cls) i++;
  return i;
}

export function wordRangeAt(text: string, pos: number): { start: number; end: number } {
  const n = text.length;
  if (!n) return { start: 0, end: 0 };
  let probe = Math.max(0, Math.min(n - 1, pos));
  const here = charClass(text[probe]);
  if ((pos >= n || here === CLASS_SPACE || here === CLASS_NEWLINE) && probe > 0) {
    const prev = charClass(text[Math.min(n, pos) - 1]);
    if (prev === CLASS_WORD || prev === CLASS_PUNCT || prev === CLASS_ATOM) probe = Math.min(n, pos) - 1;
  }
  const cls = charClass(text[probe]);
  if (cls === CLASS_ATOM || cls === CLASS_NEWLINE) return { start: probe, end: probe + 1 };
  let start = probe;
  let end = probe + 1;
  while (start > 0 && charClass(text[start - 1]) === cls) start--;
  while (end < n && charClass(text[end]) === cls) end++;
  return { start, end };
}

export function lineBounds(text: string, pos: number): { start: number; end: number; hasBreak: boolean } {
  const p = Math.max(0, Math.min(text.length, pos));
  const start = text.lastIndexOf("\n", p - 1) + 1;
  const nl = text.indexOf("\n", p);
  return { start, end: nl === -1 ? text.length : nl, hasBreak: nl !== -1 };
}

export function splitLines(text: string): LineRange[] {
  const lines: LineRange[] = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf("\n", start);
    if (nl === -1) {
      lines.push({ start, end: text.length });
      return lines;
    }
    lines.push({ start, end: nl });
    start = nl + 1;
  }
}

export function lineColumnAt(text: string, pos: number) {
  const lines = splitLines(text);
  const p = Math.max(0, Math.min(text.length, pos));
  const index = lines.findIndex(l => p >= l.start && p <= l.end);
  const line = index === -1 ? lines.length - 1 : index;
  return { lines, line, col: p - lines[line].start };
}

export function offsetAtLineColumn(lines: readonly LineRange[], line: number, col: number): number {
  const l = lines[Math.max(0, Math.min(lines.length - 1, line))];
  return l.start + Math.max(0, Math.min(l.end - l.start, col));
}

export function shouldAutoClose(text: string, pos: number, opener: string): boolean {
  const next: string | undefined = text[pos];
  const nextOk = next === undefined || /\s/.test(next) || CLOSERS.has(next) || next === CHIP_CHAR;
  if (!nextOk) return false;
  if (opener !== '"') return true;
  const prev: string | undefined = text[pos - 1];
  return prev === undefined || !WORD_CHAR_RE.test(prev);
}

export function isOvertypeCloser(text: string, pos: number, ch: string): boolean {
  return CLOSERS.has(ch) && text[pos] === ch;
}

export function isEmptyAutoPair(text: string, pos: number): boolean {
  const open: string | undefined = text[pos - 1];
  return Boolean(open && AUTO_PAIRS[open] && text[pos] === AUTO_PAIRS[open]);
}

const AUTOFORMAT_RULES = [
  { mark: "bold", re: /\*\*([^*\n￼]+)\*\*$/, delim: 2 },
  { mark: "strike", re: /~~([^~\n￼]+)~~$/, delim: 2 },
  { mark: "code", re: /`([^`\n￼]+)`$/, delim: 1 },
  { mark: "italic", re: /(?:^|[^*])\*([^*\s\n￼](?:[^*\n￼]*[^*\s\n￼])?)\*$/, delim: 1 },
];

export function detectInlineAutoformat(text: string, caret: number, typed: string) {
  if (!["*", "~", "`"].includes(typed)) return null;
  const before = text.slice(0, caret);
  for (const rule of AUTOFORMAT_RULES) {
    const m = rule.re.exec(before);
    if (!m) continue;
    const inner = m[1];
    const end = caret;
    const start = end - inner.length - rule.delim * 2;
    if (start < 0) continue;
    return { mark: rule.mark, start, end, delim: rule.delim, innerLength: inner.length };
  }
  return null;
}
