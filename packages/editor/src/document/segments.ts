// Runs cut into tokens to render them with a selection and a caret.
import { EMPTY_MARKS, isChip, normalizeMarks, normalizeRuns, runsLength } from "@/document/runs.ts";
import type { Chip, Marks, RunList } from "@/document/model.ts";

function splitTokensKeepingWhitespace(str: string) {
  const out: string[] = [];
  const re = /\S+|[ \t]+|\n/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    out.push(m[0]);
  }
  return out;
}

/** Piece of text, line break or chip to draw. */
export interface RenderToken {
  text: string;
  marks: Marks;
  selected: boolean;
  startOffset: number;
  endOffset: number;
  hasCaret: boolean;
  caretLocalOffset: number;
  isNewline: boolean;
  chip: Chip | null;
}

function caretOnlyToken(offset: number): RenderToken {
  return {
    text: "",
    marks: { ...EMPTY_MARKS },
    selected: false,
    startOffset: offset,
    endOffset: offset,
    hasCaret: true,
    caretLocalOffset: 0,
    isNewline: false,
    chip: null,
  };
}

export function segmentRunsForRender(runs: RunList, selStart = -1, selEnd = -1, caretPos = -1) {
  const list = normalizeRuns(runs);
  const total = runsLength(list);
  const hasSel = selStart >= 0 && selEnd > selStart;

  if (!list.length) {
    return [{ ...caretOnlyToken(0), hasCaret: caretPos === 0 }];
  }

  const tokens: RenderToken[] = [];
  let pos = 0;

  const pushSlice = (text: string, marks: Marks, sOff: number, eOff: number) => {
    if (!text.length) return;
    if (text === "\n") {
      tokens.push({
        text: "",
        marks,
        selected: hasSel && sOff >= selStart && eOff <= selEnd,
        startOffset: sOff,
        endOffset: eOff,
        hasCaret: caretPos === sOff,
        caretLocalOffset: 0,
        isNewline: true,
        chip: null,
      });
      return;
    }
    const isEndCaret = eOff === total && caretPos === total;
    const hasCaret = caretPos >= sOff && (caretPos < eOff || isEndCaret);
    const caretLocalOffset = hasCaret ? Math.max(0, Math.min(text.length, caretPos - sOff)) : -1;
    tokens.push({
      text,
      marks,
      selected: hasSel && sOff < selEnd && eOff > selStart,
      startOffset: sOff,
      endOffset: eOff,
      hasCaret,
      caretLocalOffset,
      isNewline: false,
      chip: null,
    });
  };

  for (const r of list) {
    if (isChip(r)) {
      const isEndCaret = pos + 1 === total && caretPos === total;
      tokens.push({
        text: "",
        marks: { ...EMPTY_MARKS },
        selected: hasSel && pos >= selStart && pos < selEnd,
        startOffset: pos,
        endOffset: pos + 1,
        hasCaret: caretPos === pos || isEndCaret,
        caretLocalOffset: caretPos === pos ? 0 : 1,
        isNewline: false,
        chip: r,
      });
      pos += 1;
      continue;
    }
    const marks = normalizeMarks(r);
    const pieces = splitTokensKeepingWhitespace(r.text);
    for (const piece of pieces) {
      const pieceLen = piece.length;
      const pStart = pos;
      const pEnd = pos + pieceLen;
      pos = pEnd;

      if (piece === "\n" || !hasSel || pEnd <= selStart || pStart >= selEnd) {
        pushSlice(piece, marks, pStart, pEnd);
        continue;
      }

      const cutPoints = [pStart];
      if (selStart > pStart && selStart < pEnd) cutPoints.push(selStart);
      if (selEnd > pStart && selEnd < pEnd) cutPoints.push(selEnd);
      cutPoints.push(pEnd);

      for (let i = 0; i < cutPoints.length - 1; i++) {
        const a = cutPoints[i];
        const b = cutPoints[i + 1];
        pushSlice(piece.slice(a - pStart, b - pStart), marks, a, b);
      }
    }
  }

  return tokens;
}

export function segmentRunsByLines(runs: RunList, selStart = -1, selEnd = -1, caretPos = -1) {
  const flat = segmentRunsForRender(runs, selStart, selEnd, caretPos);
  const lines: RenderToken[][] = [[]];
  for (const tok of flat) {
    if (tok.isNewline) {
      if (tok.hasCaret) {
        lines[lines.length - 1].push({ ...tok, isNewline: false });
      }
      lines.push([]);
    } else {
      lines[lines.length - 1].push(tok);
    }
  }
  const total = runsLength(runs);
  if (caretPos === total && lines[lines.length - 1].length === 0) {
    lines[lines.length - 1].push(caretOnlyToken(total));
  }
  return lines;
}
