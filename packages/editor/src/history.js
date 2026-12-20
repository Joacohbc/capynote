// History presentation helpers. The status shape matches crates/capynote-history.

export function emptyHistoryStatus() {
  return { commits: [], current: null, undo: null, redo: null, total: 0 };
}

export function normalizeHistoryStatus(status) {
  if (!status || typeof status !== "object") return emptyHistoryStatus();
  const commits = Array.isArray(status.commits)
    ? status.commits.map((commit) => ({
      id: String(commit.id ?? commit.hash ?? ""),
      message: String(commit.message ?? ""),
      time: Number(commit.time ?? commit.at ?? 0) || 0,
      trailers: Array.isArray(commit.trailers) ? commit.trailers : [],
    }))
    : [];
  return {
    commits,
    current: status.current ?? null,
    undo: status.undo ?? null,
    redo: status.redo ?? null,
    total: Number.isFinite(status.total) ? status.total : commits.length,
  };
}

export function formatHistoryTime(ms, locale = "es") {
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
