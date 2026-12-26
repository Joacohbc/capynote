// Blocks of a note: their kinds, how to create them and how to visit their chips.
import { EMPTY_MARKS, isChip } from "@/document/runs.ts";
import type { Block, Blocks, Chip, NoteDoc, Run, TableBlock, TextBlock, TextBlockType, TextRun } from "@/document/model.ts";

export const hasMedia = (blocks: Blocks) => listImageChips(blocks).some((c) => (c.image.media ?? "image") !== "image");

const TEXT_BLOCK_TYPES = new Set<unknown>([
  "paragraph",
  "heading",
  "bullet",
  "numbered",
  "check",
  "quote",
  "codeblock",
]);

let blockSeq = 0;

export function makeBlockId() {
  blockSeq += 1;
  return `b-${Date.now().toString(36)}-${blockSeq.toString(36)}`;
}

export const isTextBlockType = (type: unknown): type is TextBlockType => TEXT_BLOCK_TYPES.has(type);

export function isTextBlock(block: Block | null | undefined): block is TextBlock {
  return Boolean(block && isTextBlockType(block.type));
}

export function createEmptyDoc(title = "Untitled Note"): NoteDoc {
  return {
    title,
    blocks: [{ id: makeBlockId(), type: "paragraph", children: [] }],
  };
}

function headerCellRuns(c: number): TextRun[] {
  return [{ type: "text", text: `Col ${c + 1}`, ...EMPTY_MARKS, bold: true }];
}

export function createTableBlock(rows = 3, cols = 3): TableBlock {
  const rCount = Math.max(2, rows);
  const cCount = Math.max(1, cols);
  const grid: Run[][][] = [];
  for (let r = 0; r < rCount; r++) {
    const row: Run[][] = [];
    for (let c = 0; c < cCount; c++) {
      row.push(r === 0 ? headerCellRuns(c) : []);
    }
    grid.push(row);
  }
  return { id: makeBlockId(), type: "table", rows: grid, colWidths: Array(cCount).fill(null), cellWrap: "wrap" };
}

export function createHeaderCell(colIndex: number) {
  return headerCellRuns(colIndex);
}

export function forEachNodeList(blocks: Blocks, fn: (runs: Run[], block: Block) => void) {
  for (const b of blocks ?? []) {
    if (isTextBlock(b)) fn(b.children ?? [], b);
    else if (b?.type === "table") {
      for (const row of b.rows ?? []) for (const cell of row) fn(cell ?? [], b);
    }
  }
}

export function listImageChips(blocks: Blocks): Chip[] {
  const chips: Chip[] = [];
  forEachNodeList(blocks, list => {
    for (const n of list) if (isChip(n)) chips.push(n);
  });
  return chips;
}

export function computeChipOrdinals(blocks: Blocks) {
  const map = new Map<string, number>();
  listImageChips(blocks).forEach((chip, i) => map.set(chip.id, i + 1));
  return map;
}
