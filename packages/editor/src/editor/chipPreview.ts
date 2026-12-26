// Preview of a chip while the pointer is over it.
import { chipInfo } from "@/assets/media.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { EditorServices } from "@/editor/types.ts";

export type EditorPreview = ChipInfo & {
  url: string;
  width: number;
  left: number;
  top: number | null;
  bottom: number | null;
};

interface ChipPreviewOptions extends Pick<EditorServices, "root"> {
  view: Pick<Window, "innerWidth" | "innerHeight">;
  urlFor: (stagedName: string) => Promise<{ url: string }>;
  onPreview: (preview: EditorPreview | null) => void;
}

export function createChipPreview({ root, view, urlFor, onPreview }: ChipPreviewOptions) {
  // The preview has a button, so it outlives the chip hover long enough to move the pointer to it.
  const PREVIEW_GRACE_MS = 150;
  let previewTimer = 0;

  function holdPreview(): void {
    clearTimeout(previewTimer);
    previewTimer = 0;
  }

  function releasePreview(): void {
    holdPreview();
    previewTimer = setTimeout(() => onPreview(null), PREVIEW_GRACE_MS);
  }

  async function showPreview(el: HTMLElement): Promise<void> {
    const all = [...root.querySelectorAll<HTMLElement>(".nchip")];
    const info = chipInfo(el, all.indexOf(el));
    const rect = el.getBoundingClientRect();
    const { url } = await urlFor(info.staged).catch(() => ({ url: null }));
    if (!url || !el.matches(":hover")) return;
    holdPreview();
    const width = info.media === "audio" ? 300 : 420;
    const left = Math.max(8, Math.min(view.innerWidth - width - 8, rect.left));
    const below = view.innerHeight - rect.bottom > 320;
    onPreview({ ...info, url, width, left, top: below ? rect.bottom + 6 : null, bottom: below ? null : view.innerHeight - rect.top + 6 });
  }

  return { holdPreview, releasePreview, showPreview };
}
