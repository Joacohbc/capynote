// Names that the chips and their associated files take in the archive.
import { listImageChips } from "@/document/blocks.ts";
import { sanitizeAssetName, sanitizeFileName, uniqueName } from "@/document/fileNames.ts";
import type { AssociatedFile, Blocks } from "@/document/model.ts";

/** Names in the archive for a chip and its files; null keeps a file that is not stored. */
export interface AssetPlan {
  main: string;
  files: { file: AssociatedFile; exportName: string | null }[];
}

export function computeAssetPlan(blocks: Blocks) {
  const map = new Map<string, AssetPlan>();
  const firstByStaged = new Map<string, string>();
  listImageChips(blocks).forEach((chip, i) => {
    const prefix = String(i + 1).padStart(2, "0");
    const clean = sanitizeAssetName(chip.image.assetName || chip.image.stagedName || "image.png");
    const staged = chip.image.stagedName;
    const main = (staged && firstByStaged.get(staged)) || `${prefix}-${clean}`;
    if (staged && !firstByStaged.has(staged)) firstByStaged.set(staged, main);
    const used = new Set([main]);
    const files = (chip.image.files ?? []).map((file) => {
      if (!file.stagedName) return { file, exportName: null };
      const known = firstByStaged.get(file.stagedName);
      if (known) return { file, exportName: known };
      const cleanFile = sanitizeFileName(file.assetName || file.archivePath || "file.bin");
      const exportName = uniqueName(`${prefix}-${cleanFile}`, used);
      firstByStaged.set(file.stagedName, exportName);
      return { file, exportName };
    });
    map.set(chip.id, { main, files });
  });
  return map;
}

export function computeOrderedAssets(blocks: Blocks) {
  const map = new Map<string, string>();
  for (const [id, plan] of computeAssetPlan(blocks)) map.set(id, plan.main);
  return map;
}
