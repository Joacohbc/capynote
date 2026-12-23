// Undo/redo stack with coalescing for typing/deleting and a byte cap for snapshots.
export const UNDO_MAX = 200;
export const UNDO_MAX_BYTES = 4 * 1024 * 1024;
export const COALESCE_MS = 500;

type UndoEntry<T> = T & { kind: string; at: number };

interface UndoStackOptions {
  max?: number;
  maxBytes?: number;
  coalesceMs?: number;
}

function snapshotBytes(entry: { html?: string } | undefined): number {
  return typeof entry?.html === "string" ? entry.html.length * 2 : 0;
}

export function createUndoStack<T extends { html?: string }>({ max = UNDO_MAX, maxBytes = UNDO_MAX_BYTES, coalesceMs = COALESCE_MS }: UndoStackOptions = {}) {
  let undoStack: UndoEntry<T>[] = [];
  let redoStack: T[] = [];
  let coalesceBlocked = false;

  return {
    get canUndo(): boolean {
      return undoStack.length > 0;
    },
    get canRedo(): boolean {
      return redoStack.length > 0;
    },
    clear(): void {
      undoStack = [];
      redoStack = [];
      coalesceBlocked = false;
    },
    record(entry: T, kind: string, now: number = Date.now()): void {
      const last = undoStack[undoStack.length - 1];
      if (!coalesceBlocked && last && last.kind === kind && (kind === "type" || kind === "delete") && now - last.at < coalesceMs) {
        last.at = now;
        return;
      }
      coalesceBlocked = false;
      undoStack.push({ ...entry, kind, at: now });
      let bytes = undoStack.reduce((total, item) => total + snapshotBytes(item), 0);
      while (undoStack.length > max || (bytes > maxBytes && undoStack.length > 1)) {
        bytes -= snapshotBytes(undoStack.shift());
      }
      redoStack = [];
    },
    /** Forgets the last step, when its change was taken back by other means. */
    dropLast(): void {
      undoStack.pop();
    },
    undo(current: T): UndoEntry<T> | null {
      const entry = undoStack.pop();
      if (!entry) return null;
      redoStack.push(current);
      coalesceBlocked = true;
      return entry;
    },
    redo(current: T): T | null {
      const entry = redoStack.pop();
      if (!entry) return null;
      undoStack.push({ ...current, kind: "redo", at: 0 });
      coalesceBlocked = true;
      return entry;
    },
  };
}
