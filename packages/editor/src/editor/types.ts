// Shared service contract between the editor controller and its tool factories.
import type { ThresholdSnapshot, ThresholdWarning } from "carpinote-core-wasm";
import type { ConfirmFiles } from "@/annotate/session.ts";
import type { ClipboardImage, NoteHostSystem, PickedFile, StagedAsset, Translate } from "@/host.ts";
import type { ChipImage } from "@/document/model.ts";
import type { SavedSelection, SelectionView } from "@/editor/selection.ts";
import type { ImageTools } from "@/editor/images.ts";
import type { BlockTools } from "@/editor/blocks.ts";

export type ImageDimensions = {
  width: number;
  height: number;
};

export type MediaData = {
  url: string;
  dims?: ImageDimensions | null;
};

export type StageFileInput = {
  name: string;
  blob?: Blob;
  bytes?: Uint8Array;
  sizeBytes?: number;
};

export type StagedMediaFile = StagedAsset & {
  dims?: ImageDimensions | null;
};

export type StageMediaFile = (file: StageFileInput) => Promise<StagedMediaFile>;

export type StageFileSource = {
  name?: string;
  path?: string;
  blob?: Blob;
  file?: Blob;
  bytes?: Uint8Array | ArrayBufferLike | ArrayBufferView;
};

export type ImportExcalidraw = (
  text: string,
  baseName: string,
  confirmFiles: ConfirmFiles,
) => Promise<Partial<ChipImage> | null>;

export type DiagramFrom = (
  code: string,
  confirmFiles: ConfirmFiles,
) => Promise<Partial<ChipImage> | null | undefined>;

export type ExportSelection = NonNullable<NoteHostSystem["exportSelection"]>;

export interface EditorServices {
  root: HTMLElement;
  token: string;
  view: SelectionView;
  isReadOnly: () => boolean;
  t: Translate;
  selection: () => Selection | null;
  record: (kind: string) => void;
  changed: (label: string) => void;
  refreshState: () => void;
  thresholdWarnings: (before: ThresholdSnapshot, after: ThresholdSnapshot) => ThresholdWarning[];
  confirmThresholds: (warnings: ThresholdWarning[]) => Promise<boolean>;
  onNotice: (message: string) => void;
  placeCaret: (node: Node, offset: number) => void;
  placeCaretRoot: (node: Node, offset?: number) => void;
  saveRange: () => Range | null;
  restoreRange: (saved: Range | null) => void;
  saveSel: () => SavedSelection | null;
  restoreSel: (saved: SavedSelection | null) => void;
  saveSelRoot: () => SavedSelection | null;
  restoreSelRoot: (saved: SavedSelection | null) => void;
  currentCell: () => HTMLTableCellElement | null;
  createParagraph: () => HTMLElement;
  mediaDataFor: (stagedName: string) => Promise<MediaData>;
  stageFile: StageMediaFile;
  pickFiles: () => Promise<PickedFile[]>;
  insertFragment: (fragment: DocumentFragment) => void;
  decorate: () => void;
  importExcalidraw: ImportExcalidraw | null;
  contentGeneration: () => number;
  decorateTables: () => void;
  execCommand: (command: string, showUi?: boolean, value?: string | null) => boolean;
  isPaste: (el: Element | null | undefined) => boolean;
  inCode: () => boolean;
  totalTextChars: () => number;
  images: ImageTools;
  blockTools: BlockTools;
  readClipboardImage?: (() => Promise<ClipboardImage | null> | null) | null;
  readText: () => Promise<string>;
  diagramFrom: DiagramFrom;
  afterDelete: () => void;
  exportSelection: ExportSelection | null;
  /** Whether pasted addresses are shown as chips or as plain links. */
  isLinkChipOnPaste: () => boolean;
}
