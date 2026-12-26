// Resizable/wrapping table operations for the contenteditable editor.
import {
  COLUMN_STEP,
  COLUMN_STEP_LARGE,
  fitTruncateWidths,
  hasFixedWidths,
  materializeColumnWidths,
  resetColumn,
  resizeColumn,
} from "@/document/tableWidths.ts";
import {
  applyTableColumnWidths,
  applyTableCellWrap,
  clearResizeFocus,
  columnIndexOfCell,
  ensureColumnHandles,
  handleForColumn,
  measureColumnWidths,
  measureNaturalColumnWidths,
  readTableWidths,
  writeTableWidths,
} from "@/editor/tableDom.ts";
import type { EditorServices } from "@/editor/types.ts";
import type { SavedSelection } from "@/editor/selection.ts";

export function createTableTools({
  root,
  isReadOnly,
  t,
  selection,
  saveSel,
  restoreSel,
  placeCaret,
  currentCell,
  record,
  changed,
  refreshState,
  thresholdWarnings,
  confirmThresholds,
  onNotice,
  createParagraph,
}: Pick<EditorServices, "root" | "isReadOnly" | "t" | "selection" | "saveSel" | "restoreSel" | "placeCaret" | "currentCell" | "record" | "changed" | "refreshState" | "thresholdWarnings" | "confirmThresholds" | "onNotice" | "createParagraph">) {
  let stopColDrag: (() => void) | null = null;
  let columnResizeReturn: { cell: HTMLTableCellElement | null; saved: SavedSelection | null } | null = null;
  let lastTableCursor: { cell: HTMLTableCellElement; saved: SavedSelection } | null = null;

  function tableAvailableWidth(table: HTMLTableElement | null | undefined): number {
    const host = table?.closest?.<HTMLElement>(".doc") ?? table?.parentElement;
    const rect = host?.getBoundingClientRect?.();
    const width = rect && rect.width > 0 ? rect.width : host?.clientWidth ?? 0;
    if (!(width > 0)) return 0;
    const style = host ? getComputedStyle(host) : null;
    const pad = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0;
    return Math.max(0, width - pad);
  }

  function fittedTruncateWidths(table: HTMLTableElement): number[] {
    const { headers, contents } = measureNaturalColumnWidths(table);
    return fitTruncateWidths(contents, headers, tableAvailableWidth(table));
  }

  function decorateTables(): void {
    if (!root) return;
    clearResizeFocus(root);
    for (const table of root.querySelectorAll("table")) {
      if (isReadOnly()) {
        for (const handle of table.querySelectorAll(".col-resize")) handle.remove();
      } else {
        ensureColumnHandles(table, { label: t("Redimensionar columna") });
      }
      const widths = readTableWidths(table);
      const truncate = table.dataset.cellWrap === "truncate";
      if (truncate && !hasFixedWidths(widths)) applyTableColumnWidths(table, fittedTruncateWidths(table));
      else applyTableColumnWidths(table, widths ?? []);
      applyTableCellWrap(table, truncate ? "truncate" : "wrap");
    }
  }

  function tableInfoFromHandle(handle: HTMLElement | null | undefined): { table: HTMLTableElement; col: number } | null {
    const table = handle?.closest?.<HTMLTableElement>("table");
    const col = Number(handle?.dataset.col);
    if (!table || !Number.isInteger(col) || col < 0) return null;
    return { table, col };
  }

  function stepTableColumn(table: HTMLTableElement, col: number, delta: number): void {
    if (isReadOnly()) return;
    const base = materializeColumnWidths(readTableWidths(table), measureColumnWidths(table));
    record("table");
    const next = resizeColumn(base, col, delta);
    writeTableWidths(table, next);
    applyTableColumnWidths(table, next);
    refreshState();
    changed("Tabla");
  }

  function resetTableColumn(table: HTMLTableElement, col: number): void {
    if (isReadOnly()) return;
    const widths = readTableWidths(table);
    if (!widths || !hasFixedWidths(widths) || widths[col] == null) return;
    record("table");
    const next = resetColumn(widths, col);
    writeTableWidths(table, next);
    applyTableColumnWidths(table, next);
    refreshState();
    changed("Tabla");
  }

  function restoreColumnFocus(fallbackCell: HTMLTableCellElement | null = null): boolean {
    const ret = columnResizeReturn;
    columnResizeReturn = null;
    const cell = ret?.cell?.isConnected ? ret.cell : fallbackCell?.isConnected ? fallbackCell : null;
    root?.focus({ preventScroll: true });
    if (ret?.saved) restoreSel(ret.saved);
    else if (cell) placeCaret(cell, 0);
    return true;
  }

  function focusResizeHandle(handle: HTMLElement): void {
    const clear = (): void => {
      handle.classList.remove("kbd-focus");
      handle.removeEventListener("blur", clear);
    };
    handle.classList.add("kbd-focus");
    handle.addEventListener("blur", clear, { once: true });
    handle.focus({ preventScroll: true });
  }

  function firstVisibleTable(): HTMLTableElement | null {
    if (!root) return null;
    const host = root.closest(".scroll") ?? root.parentElement;
    const bounds = host?.getBoundingClientRect?.();
    const hasBounds = bounds && bounds.width > 0 && bounds.height > 0;
    for (const table of root.querySelectorAll("table")) {
      const rect = table.getBoundingClientRect?.();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      if (hasBounds && !(rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left && rect.left < bounds.right)) continue;
      return table;
    }
    return null;
  }

  function startTableColumnDrag(e: MouseEvent): boolean {
    if (isReadOnly() || e.button !== 0) return false;
    const handle = (e.target as Element | null)?.closest?.<HTMLElement>(".col-resize");
    const info = tableInfoFromHandle(handle);
    if (!info) return false;
    if (stopColDrag) {
      stopColDrag();
      stopColDrag = null;
    }
    e.preventDefault();
    e.stopPropagation();
    const win = root?.ownerDocument?.defaultView ?? globalThis;
    if (lastTableCursor?.cell?.isConnected && lastTableCursor.cell.closest("table") === info.table) {
      columnResizeReturn = lastTableCursor;
    }
    handle?.focus?.({ preventScroll: true });
    const startX = e.clientX;
    const startWidths = materializeColumnWidths(readTableWidths(info.table), measureColumnWidths(info.table));
    let recorded = false;
    const move = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX;
      if (!recorded && dx === 0) return;
      if (!recorded) {
        record("table");
        recorded = true;
      }
      const next = resizeColumn(startWidths, info.col, dx);
      writeTableWidths(info.table, next);
      applyTableColumnWidths(info.table, next);
    };
    const up = (): void => {
      win.removeEventListener("mousemove", move);
      win.removeEventListener("mouseup", up);
      stopColDrag = null;
      if (!recorded) return;
      refreshState();
      changed("Tabla");
    };
    stopColDrag = (): void => {
      win.removeEventListener("mousemove", move);
      win.removeEventListener("mouseup", up);
    };
    win.addEventListener("mousemove", move);
    win.addEventListener("mouseup", up);
    return true;
  }

  function handleTableResizeKey(e: KeyboardEvent): boolean {
    const info = tableInfoFromHandle((e.target as Element | null)?.closest?.<HTMLElement>(".col-resize"));
    if (!info) return false;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return restoreColumnFocus((e.target as Element | null)?.closest?.<HTMLElement>(".col-resize")?.closest<HTMLTableCellElement>("th, td") ?? null);
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? COLUMN_STEP_LARGE : COLUMN_STEP;
      stepTableColumn(info.table, info.col, e.key === "ArrowRight" ? step : -step);
      return true;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      resetTableColumn(info.table, info.col);
      return true;
    }
    return false;
  }

  function focusColumnResize(): boolean {
    if (isReadOnly()) return false;
    const liveSel = selection();
    let cell = currentCell();
    let saved: SavedSelection | null = null;
    if (cell?.closest("table")) saved = saveSel();
    else cell = null;
    if (!cell && !liveSel && lastTableCursor?.cell?.isConnected) {
      cell = lastTableCursor.cell;
      saved = lastTableCursor.saved;
    }
    if (!cell) {
      const table = firstVisibleTable();
      let handle: HTMLElement | null = table?.querySelector<HTMLElement>(".col-resize") ?? null;
      if (!handle && table) {
        ensureColumnHandles(table, { label: t("Redimensionar columna") });
        handle = table.querySelector<HTMLElement>(".col-resize");
      }
      if (!handle) {
        onNotice?.(t("No hay tablas visibles"));
        return false;
      }
      columnResizeReturn = { cell: handle.closest<HTMLTableCellElement>("th, td"), saved: null };
      focusResizeHandle(handle);
      return true;
    }
    const table = cell.closest<HTMLTableElement>("table");
    const col = columnIndexOfCell(cell);
    if (!table || col < 0) return false;
    let handle = handleForColumn(table, col);
    if (!handle) {
      ensureColumnHandles(table, { label: t("Redimensionar columna") });
      handle = handleForColumn(table, col);
    }
    if (!handle) return false;
    columnResizeReturn = { cell, saved };
    focusResizeHandle(handle);
    return true;
  }

  function onTableDoubleClick(e: MouseEvent): void {
    const info = tableInfoFromHandle((e.target as Element | null)?.closest?.<HTMLElement>(".col-resize"));
    if (!info) return;
    e.preventDefault();
    e.stopPropagation();
    resetTableColumn(info.table, info.col);
  }

  async function tableOp(op: string): Promise<void> {
    if (isReadOnly()) return;
    const cell = currentCell();
    if (!cell) return;
    const row = cell.parentElement as HTMLElement;
    const table = cell.closest("table") as HTMLTableElement;
    const rows = [...table.querySelectorAll("tr")];
    const col = [...row.children].indexOf(cell);
    const emptyCell = () => {
      const td = cell.ownerDocument.createElement("td");
      td.append(cell.ownerDocument.createElement("br"));
      return td;
    };
    if (op === "addRow") {
      const warnings = thresholdWarnings({ tableRows: rows.length }, { tableRows: rows.length + 1 });
      if (warnings.length && !(await confirmThresholds(warnings))) return;
    } else if (op === "addCol") {
      const warnings = thresholdWarnings({ tableCols: row.children.length }, { tableCols: row.children.length + 1 });
      if (warnings.length && !(await confirmThresholds(warnings))) return;
    }
    record("table");
    const widths = readTableWidths(table);
    if (op === "addRow") {
      const tr = cell.ownerDocument.createElement("tr");
      for (let i = 0; i < row.children.length; i++) tr.append(emptyCell());
      row.after(tr);
      placeCaret(tr.firstChild as Node, 0);
    } else if (op === "addCol") {
      for (const r of rows) r.children[col].after(emptyCell());
      if (widths) {
        widths.splice(col + 1, 0, null);
        writeTableWidths(table, widths);
      }
      placeCaret(row.children[col + 1], 0);
    } else if (op === "delRow" && rows.length > 2) {
      const target = row.nextElementSibling ?? row.previousElementSibling as Element;
      row.remove();
      placeCaret(target.children[Math.min(col, target.children.length - 1)], 0);
    } else if (op === "delCol" && row.children.length > 1) {
      for (const r of rows) r.children[col]?.remove();
      if (widths) {
        widths.splice(col, 1);
        writeTableWidths(table, widths);
      }
      placeCaret(row.children[Math.max(0, col - 1)], 0);
    } else if (op === "remove") {
      const p = createParagraph();
      table.replaceWith(p);
      placeCaret(p, 0);
    }
    if (op !== "remove") decorateTables();
    refreshState();
    changed("Tabla");
  }

  function toggleTableWrap(): void {
    if (isReadOnly()) return;
    const table = currentCell()?.closest<HTMLTableElement>("table");
    if (!table) return;
    const next = table.dataset.cellWrap === "truncate" ? "wrap" : "truncate";
    record("table");
    table.dataset.cellWrap = next;
    if (next === "truncate" && !hasFixedWidths(readTableWidths(table))) {
      applyTableColumnWidths(table, fittedTruncateWidths(table));
    } else if (next === "wrap") {
      applyTableColumnWidths(table, readTableWidths(table) ?? []);
    }
    applyTableCellWrap(table, next);
    refreshState();
    changed("Tabla");
  }

  function refitFittedTables(): void {
    if (!root) return;
    for (const table of root.querySelectorAll("table")) {
      if (table.dataset.cellWrap !== "truncate") continue;
      if (hasFixedWidths(readTableWidths(table))) continue;
      applyTableColumnWidths(table, fittedTruncateWidths(table));
    }
  }

  function rememberCursor(): void {
    const cell = currentCell();
    if (cell?.closest("table")) {
      const saved = saveSel();
      if (saved) lastTableCursor = { cell, saved };
    } else {
      lastTableCursor = null;
    }
  }

  function currentTableWrap(): "wrap" | "truncate" {
    const table = currentCell()?.closest<HTMLTableElement>("table");
    return table?.dataset?.cellWrap === "truncate" ? "truncate" : "wrap";
  }

  function destroy(): void {
    stopColDrag?.();
    stopColDrag = null;
  }

  return {
    decorateTables,
    fittedTruncateWidths,
    tableOp,
    toggleTableWrap,
    startTableColumnDrag,
    handleTableResizeKey,
    focusColumnResize,
    onTableDoubleClick,
    refitFittedTables,
    rememberCursor,
    currentTableWrap,
    destroy,
  };
}

export type TableTools = ReturnType<typeof createTableTools>;
