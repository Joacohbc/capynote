import { describe, expect, it } from "vitest";
import { emptyHistoryStatus, formatHistoryTime, normalizeHistoryStatus } from "@/history/history.ts";

describe("history helpers", () => {
  it("normalizes core status and accepts legacy hash/at shapes", () => {
    expect(emptyHistoryStatus()).toEqual({ commits: [], current: null, undo: null, redo: null, total: 0 });
    expect(normalizeHistoryStatus(null)).toEqual(emptyHistoryStatus());
    const status = normalizeHistoryStatus({
      commits: [
        { id: "a1", message: "Edit", time: 1700000000000, trailers: [{ key: "Asset", value: "n1" }] },
        { hash: "a2", message: "Legacy", at: 1700000001000 },
      ],
      current: "a1",
      undo: null,
      redo: "a2",
      total: 2,
    });
    expect(status.commits).toEqual([
      { id: "a1", message: "Edit", time: 1700000000000, trailers: [{ key: "Asset", value: "n1" }] },
      { id: "a2", message: "Legacy", time: 1700000001000, trailers: [] },
    ]);
    expect(status.current).toBe("a1");
    expect(status.redo).toBe("a2");
    expect(status.total).toBe(2);
  });

  it("formats commit timestamps compactly", () => {
    const text = formatHistoryTime(1700000000000, "es");
    expect(text).toMatch(/\d{2}\/\d{2}/);
    expect(text).toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});
