export function hexColor(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim());
  if (!match) return null;
  const digits = match[1].toLowerCase();
  if (digits.length === 3) return `#${[...digits].map((digit) => digit + digit).join("")}`;
  return `#${digits}`;
}
