// Link targets that a note may keep or open.

const ALLOWED_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** Link target allowlist: only http(s) and mailto survive; anything else is dropped and its text kept. */
export function normalizeLinkTarget(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  return ALLOWED_LINK_PROTOCOLS.has(parsed.protocol) ? trimmed : null;
}
