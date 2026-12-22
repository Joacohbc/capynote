import { describe, expect, it } from "vitest";
import { createUndoStack } from "@/editor/undo.ts";

const entry = (html) => ({ html, sel: null });

describe("undo stack", () => {
  it("coalesces typing within the delay and keeps the snapshot before the burst", () => {
    const stack = createUndoStack({ coalesceMs: 500 });
    stack.record(entry("a"), "type", 1000);
    stack.record(entry("ab"), "type", 1100);
    stack.record(entry("abc"), "type", 1700);
    expect(stack.canUndo).toBe(true);
    const first = stack.undo(entry("abcd"));
    expect(first.kind).toBe("type");
    expect(first.html).toBe("abc");
    const second = stack.undo(entry("abc"));
    expect(second.html).toBe("a");
    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(true);
  });

  it("starts a new entry for a different kind and clears redo when recording after undo", () => {
    const stack = createUndoStack();
    stack.record(entry("a"), "type", 1000);
    stack.record(entry("a!"), "format", 1010);
    stack.undo(entry("a!b"));
    expect(stack.canRedo).toBe(true);
    stack.record(entry("x"), "type", 1020);
    expect(stack.canRedo).toBe(false);
    expect(stack.undo(entry("y")).html).toBe("x");
    expect(stack.undo(entry("x")).html).toBe("a");
  });

  it("caps the stack by count and by approximate bytes", () => {
    const byCount = createUndoStack({ max: 2, maxBytes: 1000 });
    byCount.record(entry("aa"), "type", 1000);
    byCount.record(entry("bb"), "type", 2000);
    byCount.record(entry("cc"), "type", 3000);
    expect(byCount.undo(entry("dd")).html).toBe("cc");
    expect(byCount.undo(entry("cc")).html).toBe("bb");
    expect(byCount.undo(entry("bb"))).toBeNull();

    const byBytes = createUndoStack({ max: 10, maxBytes: 8 });
    byBytes.record(entry("aa"), "type", 1000);
    byBytes.record(entry("bb"), "type", 2000);
    byBytes.record(entry("cc"), "type", 3000);
    byBytes.record(entry("dd"), "type", 4000);
    expect(byBytes.undo(entry("ee")).html).toBe("dd");
    expect(byBytes.undo(entry("dd")).html).toBe("cc");
    expect(byBytes.undo(entry("cc"))).toBeNull();
  });
});
