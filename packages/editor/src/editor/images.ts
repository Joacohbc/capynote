// Image/chip staging helpers: blob URLs, load images into chips, validate and stage picked or
// pasted files, and confirm threshold warnings before inserting chips.
import { sanitizeAssetName } from "@/document/fileNames.ts";
import { isAllowedMediaExt, mediaOf } from "@/document/formatLimits.ts";
import { fitImageDimensions } from "@/document/imageSize.ts";
import { makeImageChip } from "@/document/runs.ts";
import { chipElement } from "@/editor/dom.ts";
import type { ThresholdFile, ThresholdWarning } from "carpinote-core-wasm";
import type { ConfirmFiles } from "@/annotate/session.ts";
import type { ChipImage } from "@/document/model.ts";
import type { EditorServices, ImageDimensions, StageFileSource, StagedMediaFile } from "@/editor/types.ts";

interface StagedChip {
  chip: Partial<ChipImage>;
  assetName?: undefined;
  stagedName?: undefined;
  sizeBytes?: undefined;
  dims?: undefined;
}

interface StagedFileEntry extends StagedMediaFile {
  assetName: string;
  chip?: undefined;
}

type StagedImage = StagedChip | StagedFileEntry;

interface InsertImagesOptions {
  skipConfirm?: boolean;
  warningFiles?: ThresholdFile[] | null;
  expectedGeneration?: number | null;
}

export function createImageTools({
  root,
  token,
  isReadOnly,
  t,
  thresholdWarnings,
  confirmThresholds,
  mediaDataFor,
  stageFile,
  pickFiles,
  record,
  changed,
  onNotice,
  insertFragment,
  decorate,
  saveRange,
  restoreRange,
  importExcalidraw = null,
  contentGeneration = () => 0,
}: Pick<EditorServices, "root" | "token" | "isReadOnly" | "t" | "thresholdWarnings" | "confirmThresholds" | "mediaDataFor" | "stageFile" | "pickFiles" | "record" | "changed" | "onNotice" | "insertFragment" | "decorate" | "saveRange" | "restoreRange"> & Partial<Pick<EditorServices, "importExcalidraw" | "contentGeneration">>) {
  const imageUrls = new Map<string, Promise<{ url: string; dims: ImageDimensions }>>();

  function extensionOf(path: string | null | undefined): string {
    const name = String(path ?? "").split(/[\\/]/).pop() ?? "";
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  }

  function nameOf(file: StageFileSource | null | undefined): string {
    if (typeof file?.name === "string" && file.name.trim()) return file.name;
    if (typeof file?.path === "string" && file.path.trim()) {
      const base = file.path.split(/[\\/]/).pop();
      if (base) return base;
    }
    return "clipboard.png";
  }

  async function urlFor(staged: string): Promise<{ url: string; dims: ImageDimensions }> {
    if (!imageUrls.has(staged)) {
      imageUrls.set(staged, mediaDataFor(staged).then(({ url, dims }) => ({ url, dims: dims ?? { width: 0, height: 0 } })));
    }
    return imageUrls.get(staged) as Promise<{ url: string; dims: ImageDimensions }>;
  }

  function loadImages(): void {
    for (const chip of root.querySelectorAll<HTMLElement>(".nchip:not([data-media])")) {
      urlFor(chip.dataset.staged as string).then(({ url, dims }) => {
        chip.style.setProperty("--img", `url("${url}")`);
        if (!Number(chip.dataset.w)) {
          chip.dataset.w = String(dims.width);
          chip.dataset.h = String(dims.height);
          const fit = fitImageDimensions(dims.width, dims.height, 480, 300);
          chip.style.setProperty("--w", `${fit.w}px`);
          chip.style.setProperty("--h", `${fit.h}px`);
        }
      }).catch(() => chip.classList.add("broken"));
    }
  }

  function currentAssetBytes(): number {
    let total = 0;
    for (const el of root?.querySelectorAll<HTMLElement>(".nchip") ?? []) {
      total += Number(el.dataset.size) || 0;
      try {
        const files: unknown = JSON.parse(el.dataset.files || "[]");
        if (Array.isArray(files)) for (const file of files) total += Number((file as { stagedSize?: unknown }).stagedSize) || 0;
      } catch {}
    }
    return total;
  }

  function insertChips(chips: readonly Partial<ChipImage>[]): boolean {
    record("image");
    const frag = root.ownerDocument.createDocumentFragment();
    for (const chip of chips) {
      const built = makeImageChip({ ...chip, relPath: chip.relPath ?? chip.stagedName });
      frag.append(chipElement(root.ownerDocument, built, token));
    }
    insertFragment(frag);
    decorate();
    loadImages();
    changed(chips.every((chip) => mediaOf(chip.assetName ?? chip.stagedName ?? "") === "image") ? "Imagen" : "Adjunto");
    return true;
  }

  /** Inserts one chip image already staged (for example an Excalidraw diagram) at the restored caret. */
  function insertChipImage(image: Partial<ChipImage> | null | undefined): boolean {
    if (isReadOnly() || !image) return false;
    return insertChips([image]);
  }

  async function insertImages(staged: readonly StagedImage[], { skipConfirm = false, warningFiles = null, expectedGeneration = null }: InsertImagesOptions = {}): Promise<boolean> {
    if (isReadOnly() || !staged.length) return false;
    const generation = expectedGeneration ?? contentGeneration();
    if (isReadOnly() || contentGeneration() !== generation) return false;
    const files = warningFiles ?? staged.map((s) => (s.chip
      ? { name: s.chip.assetName, bytes: Number(s.chip.sizeBytes) || 0 }
      : { name: s.assetName, bytes: Number(s.sizeBytes) || 0 }));
    const warnings = stagedFileWarnings(files, staged.length);
    if (!skipConfirm && !(await confirmThresholds(warnings))) return false;
    if (isReadOnly() || contentGeneration() !== generation) return false;
    const chips: Partial<ChipImage>[] = [];
    for (const s of staged) {
      if (s.chip) {
        chips.push(s.chip);
        continue;
      }
      const dims = s.dims ?? (await urlFor(s.stagedName).catch(() => ({ dims: { width: 0, height: 0 } }))).dims;
      chips.push({
        assetName: s.assetName,
        stagedName: s.stagedName,
        width: dims.width,
        height: dims.height,
        sizeBytes: s.sizeBytes,
        media: mediaOf(s.assetName),
      });
    }
    if (isReadOnly() || contentGeneration() !== generation) return false;
    return insertChips(chips);
  }

  function stagedFileWarnings(files: ThresholdFile[], added: number = files.length): ThresholdWarning[] {
    const count = root.querySelectorAll(".nchip").length;
    const beforeBytes = currentAssetBytes();
    const total = files.reduce((n, f) => n + (Number(f.bytes) || 0), 0);
    return thresholdWarnings(
      { attachments: count, totalBytes: beforeBytes },
      { attachments: count + added, files, totalBytes: beforeBytes + total },
    );
  }

  function isBlobLike(value: unknown): value is Blob {
    return Boolean(value)
      && typeof value === "object"
      && typeof (value as { slice?: unknown }).slice === "function"
      && typeof (value as { arrayBuffer?: unknown }).arrayBuffer === "function"
      && typeof (value as { size?: unknown }).size === "number";
  }

  async function readText(file: StageFileSource | null | undefined): Promise<string> {
    const blob = file?.blob ?? file?.file ?? (isBlobLike(file) ? file : null);
    let bytes: Uint8Array;
    if (blob) bytes = new Uint8Array(await blob.arrayBuffer());
    else if (file?.bytes instanceof Uint8Array) bytes = file.bytes;
    else if (file?.bytes instanceof ArrayBuffer) bytes = new Uint8Array(file.bytes);
    else if (ArrayBuffer.isView(file?.bytes)) bytes = new Uint8Array(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
    else if (file?.bytes && typeof file.bytes.byteLength === "number") bytes = new Uint8Array(file.bytes);
    else throw new Error("unreadable file");
    return new TextDecoder().decode(bytes);
  }

  async function stageFiles(files: readonly (StageFileSource | null | undefined)[] | null | undefined): Promise<boolean> {
    if (isReadOnly()) return false;
    const generation = contentGeneration();
    const staged: StagedImage[] = [];
    const warningFiles: ThresholdFile[] = [];
    for (const file of files ?? []) {
      if (isReadOnly() || contentGeneration() !== generation) return false;
      const sourceName = nameOf(file);
      const displayName = sourceName.split(/[\\/]/).pop() || sourceName;
      const ext = extensionOf(sourceName);
      if (ext === "excalidraw") {
        const addedFiles: ThresholdFile[] = [];
        try {
          const text = await readText(file);
          if (typeof importExcalidraw !== "function") throw new Error("no importer");
          const image = await importExcalidraw(text, displayName, async (added) => {
            if (Array.isArray(added)) addedFiles.push(...added);
            return true;
          });
          if (!image) {
            onNotice(t("{name}: no es un dibujo de Excalidraw que se pueda abrir", { name: displayName }));
            continue;
          }
          staged.push({ chip: image });
          warningFiles.push(...(addedFiles.length ? addedFiles : [{ name: image.assetName, bytes: Number(image.sizeBytes) || 0 }]));
        } catch {
          onNotice(t("{name}: no es un dibujo de Excalidraw que se pueda abrir", { name: displayName }));
        }
        continue;
      }
      if (!isAllowedMediaExt(ext)) {
        onNotice(t("{name}: formato no soportado", { name: displayName }));
        continue;
      }
      const assetName = sanitizeAssetName(displayName, ext);
      try {
        const blob = file?.blob ?? file?.file ?? (isBlobLike(file) ? file : null);
        const bytes = !blob && file?.bytes instanceof Uint8Array ? file.bytes : null;
        const res = await stageFile({
          name: assetName,
          ...(blob ? { blob, sizeBytes: blob.size } : { bytes: bytes ?? new Uint8Array() }),
        });
        staged.push({ ...res, assetName });
        warningFiles.push({ name: assetName, bytes: Number(res.sizeBytes) || 0 });
      } catch (error) {
        onNotice(String(error));
      }
    }
    if (!staged.length) return false;
    return insertImages(staged, { warningFiles, expectedGeneration: generation });
  }

  async function stageBlob(blob: Blob | null | undefined, name: string | null | undefined): Promise<StagedFileEntry> {
    const fromName = extensionOf(name ?? "");
    const typeSub = (blob?.type?.split("/")[1] ?? "png")
      .replace("jpeg", "jpg")
      .replace("svg+xml", "svg")
      .replace("quicktime", "mov")
      .replace("mpeg", "mp3")
      .replace("x-m4a", "m4a");
    const ext = isAllowedMediaExt(fromName) ? fromName : typeSub;
    const assetName = sanitizeAssetName(name || `clipboard.${ext}`, ext);
    const res = isBlobLike(blob)
      ? await stageFile({ name: assetName, blob, sizeBytes: blob.size })
      : await stageFile({ name: assetName, bytes: new Uint8Array() });
    return { ...res, assetName };
  }

  async function pickImages(): Promise<void> {
    const saved = saveRange();
    const picked = await pickFiles().catch(() => []);
    root.focus();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (saved) restoreRange(saved);
    if (picked?.length) await stageFiles(picked);
  }

  function dispose(): void {
    for (const pending of imageUrls.values()) {
      pending.then(({ url }) => URL.revokeObjectURL(url)).catch(() => {});
    }
    imageUrls.clear();
  }

  /** Threshold warnings for files that change an existing chip. */
  function confirmFiles(files: Parameters<ConfirmFiles>[0]): ReturnType<ConfirmFiles> {
    return confirmThresholds(stagedFileWarnings(files, 0));
  }

  return {
    confirmFiles,
    urlFor,
    loadImages,
    insertImages,
    insertChipImage,
    stagedFileWarnings,
    stageFiles,
    stageBlob,
    pickImages,
    dispose,
  };
}

export type ImageTools = ReturnType<typeof createImageTools>;
