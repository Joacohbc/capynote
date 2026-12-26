// Shapes of a note in memory. `extra` keeps the fields that this version does not know, so that
// saving never drops them.

/** Values of a JSON object that this version does not check. */
export type Fields = Record<string, unknown>;

export interface Marks {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  link: string | null;
  /** Shows the link as a chip with the icon of its site. */
  linkChip?: LinkChip;
}

/** `icon` is chosen by hand; without it, the domain decides. Other fields are kept as they are. */
export interface LinkChip extends Fields {
  icon?: string;
}

export type MarkKey = Exclude<keyof Marks, "linkChip">;

export interface TextRun extends Marks {
  type: "text";
  text: string;
}

/** File that belongs to a chip, such as the original of an annotated image. */
export interface AssociatedFile extends Fields {
  archivePath?: string;
  assetName?: string;
  /** Missing when the archive does not have the file; its reference is kept anyway. */
  stagedName?: string;
  stagedSize?: number;
  role?: string;
}

export interface ChipImage {
  assetName: string;
  stagedName?: string;
  relPath?: string;
  caption: string;
  width: number;
  height: number;
  sizeBytes: number;
  /** "image", "video" or "audio"; a newer editor may write others. */
  media: string;
  files?: AssociatedFile[];
  extra?: Fields;
}

export interface Chip {
  type: "chip";
  id: string;
  text: string;
  image: ChipImage;
}

export type Run = TextRun | Chip;

/** Text that may still lack marks, or a chip. */
export type RunInput = Chip | ({ type?: "text"; text: string } & Partial<Marks>);

export type RunList = readonly RunInput[] | null | undefined;

export type TextBlockType = "paragraph" | "heading" | "bullet" | "numbered" | "check" | "quote" | "codeblock";

export interface TextBlock {
  id: string;
  type: TextBlockType;
  level?: number;
  indent?: number;
  checked?: boolean;
  children: Run[];
  extra?: Fields;
}

/** Width of each column in pixels; null is automatic. */
export type ColumnWidths = (number | null)[];

export interface TableBlock {
  id: string;
  type: "table";
  rows: Run[][][];
  colWidths?: ColumnWidths;
  cellWrap?: "wrap" | "truncate";
  extra?: Fields;
}

export interface DividerBlock {
  id: string;
  type: "divider";
  extra?: Fields;
}

export type Block = TextBlock | TableBlock | DividerBlock;

export interface NoteDoc {
  title: string;
  blocks: Block[];
}

/** Stored binaries by archive path and by name. */
export type AssetLookup = ReadonlyMap<string, Partial<ChipImage>>;

export type Blocks = readonly Block[] | null | undefined;
export type Name = string | null | undefined;
