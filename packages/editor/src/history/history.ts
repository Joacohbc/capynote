// History presentation helpers. The status shape matches crates/carpinote-history.
import type { HistoryStatus, Trailer } from "@/host.ts";

interface RawHistoryCommit {
  id?: unknown;
  hash?: unknown;
  message?: unknown;
  time?: unknown;
  at?: unknown;
  trailers?: unknown;
}

interface RawHistoryStatus {
  commits?: unknown;
  current?: string | null;
  undo?: string | null;
  redo?: string | null;
  total?: unknown;
}

export function emptyHistoryStatus(): HistoryStatus {
  return { commits: [], current: null, undo: null, redo: null, total: 0 };
}

export function normalizeHistoryStatus(status: unknown): HistoryStatus {
  if (!status || typeof status !== "object") return emptyHistoryStatus();
  const commits = Array.isArray((status as RawHistoryStatus).commits)
    ? ((status as RawHistoryStatus).commits as RawHistoryCommit[]).map((commit) => ({
      id: String(commit.id ?? commit.hash ?? ""),
      message: String(commit.message ?? ""),
      time: Number(commit.time ?? commit.at ?? 0) || 0,
      trailers: Array.isArray(commit.trailers) ? commit.trailers as Trailer[] : [],
    }))
    : [];
  return {
    commits,
    current: (status as RawHistoryStatus).current ?? null,
    undo: (status as RawHistoryStatus).undo ?? null,
    redo: (status as RawHistoryStatus).redo ?? null,
    total: Number.isFinite((status as RawHistoryStatus).total) ? (status as RawHistoryStatus).total as number : commits.length,
  };
}

export function formatHistoryTime(ms: unknown, locale: string = "es"): string {
  const time = new Date(Number(ms) || 0).toLocaleString(locale === "en" ? "en" : "es", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return time;
}
