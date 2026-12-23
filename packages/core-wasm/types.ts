// Shapes that cross the WASM boundary. They mirror the structs of `carpinote-core` and the
// responses built in `crates/carpinote-wasm`; test/types.test.js fails when a field is missing.

/** Warning thresholds, extension lists and memory ceilings; the core owns every value. */
export interface Limits {
  formatVersion: number;
  maxDocVersion: number;
  maxDocJsonVersion: number;
  maxBlocks: number;
  maxImages: number;
  maxAssets: number;
  maxTableRows: number;
  maxTableCols: number;
  maxTextChars: number;
  maxImageBytes: number;
  maxAudioBytes: number;
  maxAssetBytes: number;
  maxArchiveBytes: number;
  maxUncompressedBytes: number;
  maxCompressionRatio: number;
  maxHistoryBundleBytes: number;
  imageExts: string[];
  videoExts: string[];
  audioExts: string[];
  alreadyCompressedExts: string[];
  wasmMemoryBudget: number;
  wasmMaxBufferBytes: number;
}

export type MemoryCeilings = Pick<Limits, "wasmMemoryBudget" | "wasmMaxBufferBytes">;

export interface ArchiveAsset {
  path: string;
  name: string;
  sizeBytes: number;
  /** Zip entry index that `assetBytes` takes. */
  index: number;
}

export interface OpenedArchive {
  markdown: string;
  docJson: string | null;
  title: string;
  meta: string;
  sourceVersion: number;
  /** Why the note must stay read-only, other than a newer version. */
  readOnlyReason: string | null;
  assets: ArchiveAsset[];
  /** Entry of `history.bundle` that `bundleBytes` takes. */
  history: { index: number; sizeBytes: number } | null;
}

export interface Inspection {
  entries: number;
  compressedBytes: number;
  uncompressedBytes: number;
  largest: { name: string; bytes: number };
  ratio: number;
  warnings: string[];
  neededBytes: number;
  neededMemory: number;
}

export interface ThresholdFile {
  key?: string;
  name?: string;
  bytes: number;
}

export interface ThresholdSnapshot {
  attachments?: number;
  files?: ThresholdFile[];
  file?: ThresholdFile;
  totalBytes?: number;
  blocks?: number;
  tableRows?: number;
  tableCols?: number;
  chars?: number;
}

export interface ThresholdWarning {
  key: string;
  n?: number;
  bytes?: number;
  name?: string;
  limit?: number;
}

export interface PackInput {
  markdown: string;
  docJson: string;
  meta?: string;
  title?: string;
  sourceVersion: number;
  clockMs: number;
  /** Names of the assets, in the order of their bytes. */
  assets: { exportName: string }[];
}
