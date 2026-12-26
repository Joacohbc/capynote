// Shared DOM helpers for resizable/wrapping tables: colgroups, handles and hover tooltips.

import { MAX_COL_WIDTH, MIN_COL_WIDTH, hasFixedWidths, isColumnWidth, normalizeColumnWidths, totalWidth } from "@/document/tableWidths.ts";
import type { ColumnWidths } from "@/document/model.ts";

export const COL_RESIZE_CLASS = "col-resize";

const hoveredTitles = new WeakMap<HTMLElement, string | null>();
const activeHoverCells = new Set<HTMLElement>();

interface TableColumnTargetOptions {
  node?: Node | null;
  root?: Element | null;
  expandedHost?: Element | null;
  expandedIndex?: number | null;
}

type TableColumnTarget = { cell: HTMLTableCellElement | null; table: HTMLTableElement; col: number };

interface ClosestTarget extends EventTarget {
  closest?(selectors: string): HTMLElement | null;
}

interface TooltipEvent {
  type: string;
  target?: ClosestTarget | null;
  relatedTarget?: EventTarget | null;
}

function cellSpan(cell: HTMLTableCellElement): number {
  const raw = cell.getAttribute?.("colspan");
  const span = Number(raw ?? cell.colSpan ?? 1);
  return Number.isInteger(span) && span > 0 ? span : 1;
}

function ownCellsOf(row: Element | null | undefined): HTMLTableCellElement[] {
  return [...(row?.children ?? [])].filter((cell) => cell.tagName === "TH" || cell.tagName === "TD") as HTMLTableCellElement[];
}

/** Rows owned by the table, excluding rows inside nested tables. */
export function ownRowsOf(table: HTMLTableElement | null | undefined): HTMLTableRowElement[] {
  const rows: HTMLTableRowElement[] = [];
  for (const child of table?.children ?? []) {
    if (child.tagName === "TR") rows.push(child as HTMLTableRowElement);
    else if (child.tagName === "THEAD" || child.tagName === "TBODY" || child.tagName === "TFOOT") {
      for (const row of child.children ?? []) if (row.tagName === "TR") rows.push(row as HTMLTableRowElement);
    }
  }
  return rows;
}

export function headerRowOf(table: HTMLTableElement | null | undefined): HTMLTableRowElement | null {
  const rows = ownRowsOf(table);
  return rows.find((row) => row.parentElement?.tagName === "THEAD") ?? rows[0] ?? null;
}

export function headerCellsOf(table: HTMLTableElement | null | undefined): HTMLTableCellElement[] {
  return ownCellsOf(headerRowOf(table));
}

function headerEntriesOf(table: HTMLTableElement | null | undefined): { cell: HTMLTableCellElement; col: number; span: number; lastCol: number }[] {
  const entries: { cell: HTMLTableCellElement; col: number; span: number; lastCol: number }[] = [];
  let col = 0;
  for (const cell of headerCellsOf(table)) {
    const span = cellSpan(cell);
    entries.push({ cell, col, span, lastCol: col + span - 1 });
    col += span;
  }
  return entries;
}

/** Number of columns in the table's own rows, honoring colspan and ignoring nested tables. */
export function tableColumnCount(table: HTMLTableElement | null | undefined): number {
  let count = 0;
  for (const row of ownRowsOf(table)) {
    const cols = ownCellsOf(row).reduce((sum, cell) => sum + cellSpan(cell), 0);
    count = Math.max(count, cols);
  }
  return count;
}

function measuredCellWidth(cell: HTMLTableCellElement): number {
  const rect = cell.getBoundingClientRect?.();
  const rendered = rect && Number.isFinite(rect.width) ? rect.width : 0;
  if (rendered > 0) return Math.max(MIN_COL_WIDTH, Math.round(rendered));
  const styled = parseFloat(cell.style?.width || "");
  return Number.isFinite(styled) && styled > 0 ? Math.max(MIN_COL_WIDTH, Math.round(styled)) : MIN_COL_WIDTH;
}

export const TABLE_MEASURE_CLASS = "table-measure-clone";

/** Clones a table off-screen in the same container to measure natural widths with its real styles. */
export function prepareTableMeasureClone(table: HTMLTableElement | null | undefined, container: Element | null | undefined = table?.parentElement): HTMLTableElement | null {
  if (!table || !container) return null;
  const clone = table.cloneNode(true) as HTMLTableElement;
  for (const handle of clone.querySelectorAll(`.${COL_RESIZE_CLASS}`)) handle.remove();
  for (const colgroup of [...(clone.children ?? [])]) {
    if (colgroup.tagName === "COLGROUP") colgroup.remove();
  }
  clone.classList.remove("table-resized", "cells-truncate", "cells-wrap");
  clone.classList.add(TABLE_MEASURE_CLASS);
  clone.removeAttribute("id");
  Object.assign(clone.style, {
    position: "absolute",
    visibility: "hidden",
    left: "-99999px",
    top: "0",
    pointerEvents: "none",
    tableLayout: "auto",
    width: "max-content",
    maxWidth: "none",
    minWidth: "0",
    margin: "0",
  });
  for (const cell of clone.querySelectorAll<HTMLTableCellElement>("th, td")) {
    Object.assign(cell.style, {
      whiteSpace: "nowrap",
      width: "auto",
      maxWidth: "none",
      minWidth: "0",
      overflow: "visible",
      textOverflow: "clip",
    });
  }
  container.appendChild(clone);
  return clone;
}

function measuredCloneWidth(cell: HTMLTableCellElement): number {
  const width = cell.getBoundingClientRect?.().width ?? 0;
  return width > 0 ? Math.ceil(width) + 1 : 0;
}

/** Natural header and content widths per column, used to fit truncated cells without squeezing headers. */
export function measureNaturalColumnWidths(table: HTMLTableElement | null | undefined): { headers: number[]; contents: number[] } {
  const count = Math.max(1, tableColumnCount(table));
  const headers: number[] = new Array(count).fill(0);
  const contents: number[] = new Array(count).fill(0);
  const clone = prepareTableMeasureClone(table);
  if (!clone) {
    const fallback = (): number => MIN_COL_WIDTH;
    return { headers: Array.from({ length: count }, fallback), contents: Array.from({ length: count }, fallback) };
  }
  try {
    let headerCol = 0;
    for (const cell of ownCellsOf(headerRowOf(clone))) {
      const span = cellSpan(cell);
      if (span === 1 && headerCol < count) headers[headerCol] = Math.max(headers[headerCol], measuredCloneWidth(cell));
      headerCol += span;
    }
    for (const row of ownRowsOf(clone)) {
      let rowCol = 0;
      for (const cell of ownCellsOf(row)) {
        const span = cellSpan(cell);
        if (span === 1 && rowCol < count) contents[rowCol] = Math.max(contents[rowCol], measuredCloneWidth(cell));
        rowCol += span;
      }
    }
  } finally {
    clone.remove();
  }
  const fallback = (value: number): number => (value > 0 ? value : MIN_COL_WIDTH);
  return { headers: headers.map(fallback), contents: contents.map(fallback) };
}

/** Column index of a cell inside its own row, accounting for colspan. */
export function columnIndexOfCell(cell: HTMLTableCellElement | null | undefined): number {
  const row = cell?.parentElement;
  if (!row) return -1;
  let col = 0;
  for (const sibling of ownCellsOf(row)) {
    if (sibling === cell) return col;
    col += cellSpan(sibling);
  }
  return -1;
}

/** The resize handle of the header cell that covers `col` (its right border). */
export function handleForColumn(table: HTMLTableElement | null | undefined, col: number): HTMLElement | null {
  if (!table) return null;
  for (const { cell, col: start, lastCol } of headerEntriesOf(table)) {
    if (col < start || col > lastCol) continue;
    return ([...(cell.children ?? [])].find((child) => child.classList?.contains(COL_RESIZE_CLASS)) as HTMLElement | undefined) ?? null;
  }
  return null;
}

export function measureColumnWidths(table: HTMLTableElement | null | undefined): number[] {
  const count = Math.max(1, tableColumnCount(table));
  const out: number[] = new Array(count).fill(0);
  const colgroup = [...(table?.children ?? [])].find((child) => child.tagName === "COLGROUP" && (child as HTMLElement).dataset.capyCols) as HTMLElement | undefined;
  if (colgroup) {
    [...colgroup.children].forEach((col, index) => {
      const width = parseFloat((col as HTMLElement).style?.width || "");
      if (index < count && Number.isFinite(width) && width > 0) out[index] = width;
    });
  }
  let col = 0;
  for (const { cell, span } of headerEntriesOf(table)) {
    const width = measuredCellWidth(cell);
    if (span === 1) {
      if (col < count) out[col] = Math.max(out[col], width);
    } else {
      const share = width / span;
      for (let i = 0; i < span && col + i < count; i++) if (!out[col + i]) out[col + i] = share;
    }
    col += span;
  }
  return out.map((width) => (width > 0 ? Math.max(MIN_COL_WIDTH, Math.round(width)) : MIN_COL_WIDTH));
}

function handleWidths(table: HTMLTableElement | null | undefined, widths: ColumnWidths | null = null): number[] {
  const cols = Math.max(1, tableColumnCount(table));
  const normalized = normalizeColumnWidths(widths ?? [], cols);
  const measured = measureColumnWidths(table);
  return Array.from({ length: cols }, (_, index) => normalized[index] ?? measured[index] ?? MIN_COL_WIDTH);
}

function syncColumnHandleValues(table: HTMLTableElement | null | undefined, widths: ColumnWidths | null = null): void {
  const values = handleWidths(table, widths);
  for (const handle of table?.querySelectorAll?.<HTMLElement>(`.${COL_RESIZE_CLASS}`) ?? []) {
    const col = Number(handle.dataset.col);
    const value = Number.isInteger(col) ? values[col] ?? MIN_COL_WIDTH : MIN_COL_WIDTH;
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("aria-valuemin", String(MIN_COL_WIDTH));
    handle.setAttribute("aria-valuemax", String(Math.max(MAX_COL_WIDTH, value)));
    handle.setAttribute("aria-valuenow", String(Math.round(value)));
  }
}

/** Adds one focusable resize handle to every header cell, idempotently. */
export function ensureColumnHandles(table: HTMLTableElement | null | undefined, { label = "", doc = table?.ownerDocument }: { label?: string; doc?: Document | null } = {}): void {
  if (!table || !doc) return;
  for (const { cell, lastCol } of headerEntriesOf(table)) {
    const handles = [...(cell.children ?? [])].filter((child) => child.classList?.contains(COL_RESIZE_CLASS)) as HTMLElement[];
    let handle = handles.shift();
    for (const extra of handles) extra.remove();
    if (!handle) {
      handle = doc.createElement("span");
      handle.className = COL_RESIZE_CLASS;
      handle.setAttribute("contenteditable", "false");
      handle.setAttribute("role", "separator");
      handle.setAttribute("tabindex", "0");
      cell.appendChild(handle);
    }
    handle.setAttribute("aria-orientation", "vertical");
    handle.dataset.col = String(lastCol);
    if (label) {
      handle.setAttribute("aria-label", label);
      handle.title = label;
    }
  }
  syncColumnHandleValues(table);
}

/** Converts `colWidths` into fixed-layout `<colgroup>` widths, or removes them when all are automatic. */
export function applyTableColumnWidths(table: HTMLTableElement | null | undefined, rawWidths: ColumnWidths | null | undefined): void {
  if (!table) return;
  const cols = tableColumnCount(table);
  const doc = table.ownerDocument;
  for (const child of [...(table.children ?? [])]) {
    if (child.tagName === "COLGROUP" && (child as HTMLElement).dataset.capyCols) child.remove();
  }
  const fixed = hasFixedWidths(rawWidths);
  if (!fixed) {
    table.classList.remove("table-resized");
    table.style.tableLayout = "";
    table.style.width = "";
    syncColumnHandleValues(table);
    return;
  }
  const widths = normalizeColumnWidths(rawWidths, cols);
  const colgroup = doc.createElement("colgroup");
  colgroup.dataset.capyCols = "1";
  for (const width of widths) {
    const col = doc.createElement("col");
    if (isColumnWidth(width)) col.style.width = `${width}px`;
    colgroup.appendChild(col);
  }
  table.insertBefore(colgroup, table.firstChild);
  table.classList.add("table-resized");
  table.style.tableLayout = "fixed";
  const allFixed = cols > 0 && widths.every(isColumnWidth);
  table.style.width = allFixed ? `${totalWidth(widths)}px` : "";
  syncColumnHandleValues(table, widths);
}

function restoreHoveredTitle(cell: HTMLElement): void {
  if (!hoveredTitles.has(cell)) return;
  const original = hoveredTitles.get(cell);
  hoveredTitles.delete(cell);
  activeHoverCells.delete(cell);
  if (original != null) cell.title = original;
  else cell.removeAttribute("title");
}

function pruneDisconnectedHoverCells(keepRoot: Element | null = null): void {
  for (const cell of activeHoverCells) {
    if (cell.isConnected || keepRoot?.contains(cell)) continue;
    hoveredTitles.delete(cell);
    activeHoverCells.delete(cell);
  }
}

/** Restores any transient truncate tooltip inside `root` (undo snapshots, clipboard, mode changes). */
export function clearHoverTooltips(root: Element | null | undefined): void {
  pruneDisconnectedHoverCells(root);
  for (const cell of root?.querySelectorAll?.<HTMLTableCellElement>("th, td") ?? []) restoreHoveredTitle(cell);
}

/** Removes the programmatic keyboard focus mark before snapshots/copies so it never gets stuck. */
export function clearResizeFocus(root: Element | null | undefined): void {
  for (const handle of root?.querySelectorAll?.(`.${COL_RESIZE_CLASS}.kbd-focus`) ?? []) handle.classList.remove("kbd-focus");
}

const opensWithNewline = (pre: Element): boolean => (pre.textContent as string).startsWith("\n");

/** The HTML parser drops the first newline of a PRE, so in HTML it needs one more to survive. */
export function keepLeadingNewlines(clone: Element): void {
  for (const pre of clone.querySelectorAll?.("pre") ?? []) if (opensWithNewline(pre)) pre.prepend("\n");
}

/** On the chips inside the selected text, which the browser does not highlight. */
export const IN_SELECTION_CLASS = "in-selection";

export function clearSelectionMarks(root: ParentNode): void {
  for (const el of root.querySelectorAll(`.${IN_SELECTION_CLASS}`)) el.classList.remove(IN_SELECTION_CLASS);
}

/** Serializes `root` without transient focus marks or hover tooltips, leaving the live DOM intact. */
export function snapshotInnerHtml(root: HTMLElement | null | undefined): string {
  if (!root) return "";
  pruneDisconnectedHoverCells(root);
  const hasFocusMark = Boolean(root.querySelector?.(`.${COL_RESIZE_CLASS}.kbd-focus`));
  let hasHover = false;
  for (const cell of activeHoverCells) {
    if (root.contains(cell)) {
      hasHover = true;
      break;
    }
  }
  const hasSelectionMark = Boolean(root.querySelector?.(`.${IN_SELECTION_CLASS}`));
  const hasLeadingNewline = [...(root.querySelectorAll?.("pre") ?? [])].some(opensWithNewline);
  if (!hasFocusMark && !hasHover && !hasSelectionMark && !hasLeadingNewline) return root.innerHTML;
  const clone = root.cloneNode(true) as HTMLElement;
  clearSelectionMarks(clone);
  keepLeadingNewlines(clone);
  const liveCells = [...(root.querySelectorAll?.<HTMLTableCellElement>("th, td") ?? [])];
  const cloneCells = [...(clone.querySelectorAll?.<HTMLTableCellElement>("th, td") ?? [])];
  liveCells.forEach((cell, index) => {
    if (!hoveredTitles.has(cell)) return;
    const target = cloneCells[index];
    if (!target) return;
    const original = hoveredTitles.get(cell);
    if (original != null) target.title = original;
    else target.removeAttribute("title");
  });
  for (const handle of clone.querySelectorAll?.(`.${COL_RESIZE_CLASS}.kbd-focus`) ?? []) handle.classList.remove("kbd-focus");
  return clone.innerHTML;
}

/**
 * Resolves the table and column for a table command. While the expanded table is open, cells
 * outside `expandedHost` are mapped to the matching duplicate table index and column in the host.
 */
export function resolveTableColumnTarget({ node, root, expandedHost = null, expandedIndex = null }: TableColumnTargetOptions = {}): TableColumnTarget | null {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  const cell = (el as Element | null | undefined)?.closest?.<HTMLTableCellElement>("td, th") ?? null;
  if (!cell) return null;
  if (expandedHost) {
    if (expandedHost.contains(cell)) {
      const table = cell.closest<HTMLTableElement>("table");
      if (!table || !expandedHost.contains(table)) return null;
      const col = columnIndexOfCell(cell);
      return col >= 0 ? { cell, table, col } : null;
    }
    if (!root?.contains(cell)) return null;
    const sourceTable = cell.closest<HTMLTableElement>("table");
    const sourceIndex = Number(sourceTable?.dataset?.tableIndex ?? -1);
    if (!sourceTable || sourceIndex < 0) return null;
    if (expandedIndex != null && sourceIndex !== expandedIndex) return null;
    const col = columnIndexOfCell(cell);
    if (col < 0) return null;
    const hostTable = expandedHost.querySelector<HTMLTableElement>(`table[data-table-index="${sourceIndex}"]`);
    if (!hostTable) return null;
    const handle = handleForColumn(hostTable, col);
    return { cell: handle?.closest?.<HTMLTableCellElement>("th, td") ?? null, table: hostTable, col };
  }
  if (!root?.contains(cell)) return null;
  const table = cell.closest<HTMLTableElement>("table");
  const col = columnIndexOfCell(cell);
  return table && col >= 0 ? { cell, table, col } : null;
}

/** Sets the full cell text as a native title only while hovering a truncated cell. */
export function handleTableTooltipHover(e: TooltipEvent): void {
  const cell = e?.target?.closest?.("th, td");
  if (!cell) return;
  if (e.type === "mouseover") {
    if (cell.contains(e.relatedTarget as Node | null)) return;
    if (!cell.closest("table.cells-truncate")) return;
    if (!hoveredTitles.has(cell)) hoveredTitles.set(cell, cell.getAttribute("title"));
    activeHoverCells.add(cell);
    const text = cell.textContent ?? "";
    if (text) cell.title = text;
    else cell.removeAttribute("title");
    return;
  }
  if (e.type === "mouseout" && !cell.contains(e.relatedTarget as Node | null)) restoreHoveredTitle(cell);
}

/** Truncates every cell to one line, or restores wrapping; tooltips are added on hover only. */
export function applyTableCellWrap(table: HTMLTableElement | null | undefined, mode: "wrap" | "truncate"): void {
  if (!table) return;
  clearHoverTooltips(table);
  const truncate = mode === "truncate";
  table.classList.toggle("cells-truncate", truncate);
  table.classList.toggle("cells-wrap", !truncate);
  for (const cell of table.querySelectorAll<HTMLTableCellElement>("th, td")) {
    if (cell.dataset.capyTitle !== "1") continue;
    if (cell.dataset.capyOrigTitle != null) cell.title = cell.dataset.capyOrigTitle;
    else cell.removeAttribute("title");
    delete cell.dataset.capyTitle;
    delete cell.dataset.capyOrigTitle;
  }
}

export function readTableWidths(table: HTMLTableElement | null | undefined): ColumnWidths | undefined {
  let raw: unknown;
  try { raw = table?.dataset?.colWidths ? JSON.parse(table.dataset.colWidths) : undefined; } catch { return undefined; }
  if (!Array.isArray(raw)) return undefined;
  return normalizeColumnWidths(raw);
}

export function writeTableWidths(table: HTMLTableElement | null | undefined, widths: ColumnWidths | null | undefined): void {
  if (!table) return;
  if (!Array.isArray(widths)) {
    delete table.dataset.colWidths;
    return;
  }
  table.dataset.colWidths = JSON.stringify(normalizeColumnWidths(widths));
}
