// Shared note file names: path basename and note extensions, without DOM access.
export const NOTE_EXTENSIONS = ["carpi", "capynote"] as const;

export function fileNameOf(path: string | null | undefined): string {
  return String(path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
}

export function hasNoteExtension(name: string): boolean {
  const lower = String(name ?? "").toLowerCase();
  return NOTE_EXTENSIONS.some((ext) => lower.endsWith(`.${ext}`));
}

export function stripNoteExtension(name: string): string {
  const text = String(name ?? "");
  const lower = text.toLowerCase();
  for (const ext of NOTE_EXTENSIONS) {
    const suffix = `.${ext}`;
    if (lower.endsWith(suffix)) return text.slice(0, -suffix.length);
  }
  return text;
}

export function noteNameOf(path: string | null | undefined): string {
  return stripNoteExtension(fileNameOf(path));
}
