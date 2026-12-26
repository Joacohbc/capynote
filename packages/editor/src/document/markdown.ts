// `note.md`: blocks to Markdown and back (.docs/format.md).
import { computeOrderedAssets } from "@/document/assetPlan.ts";
import { isTextBlock, listImageChips, makeBlockId } from "@/document/blocks.ts";
import { MEDIA_WORD } from "@/document/formatLimits.ts";
import { CHIP_CHAR, EMPTY_MARKS, isChip, makeImageChip, normalizeRuns, runsPlainText } from "@/document/runs.ts";
import { fencedMermaid, mermaidCode } from "@/mermaid/source.ts";
import type { AssetLookup, Block, Marks, Name, NoteDoc, Run, RunList } from "@/document/model.ts";

function escapeMdAlt(text: string) {
  return String(text ?? "").replace(/[\r\n]+/g, " ").replace(/([\[\]])/g, "\\$1").trim();
}

interface MarkdownOptions {
  /** Names in the archive by chip id; a chip without a name is left out. */
  assetMap?: ReadonlyMap<string, string> | null;
  imagePathPrefix?: string;
}

export function serializeRunsToMarkdown(runs: RunList, { assetMap = null, imagePathPrefix = "assets/" }: MarkdownOptions = {}) {
  const list = normalizeRuns(runs);
  let out = "";
  for (const r of list) {
    if (isChip(r)) {
      const exportName = assetMap?.get(r.id);
      if (!exportName) continue;
      const alt = escapeMdAlt(r.image.caption || r.image.assetName || "image");
      const media = r.image.media ?? "image";
      out += media === "image" ? `![${alt}](${imagePathPrefix}${exportName})` : `[${MEDIA_WORD[media]}: ${alt}](${imagePathPrefix}${exportName})`;
      continue;
    }
    let chunk = r.text;
    if (r.code) {
      chunk = `\`${chunk.replace(/`/g, "\\`")}\``;
    } else {
      if (r.linkChip) chunk = `[${escapeMdAlt(chunk)}](${(r.link ?? "").replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
      else if (r.link) chunk = `[${chunk}](${r.link})`;
      if (r.underline) chunk = `<u>${chunk}</u>`;
      if (r.strike) chunk = `~~${chunk}~~`;
      if (r.italic) chunk = `*${chunk}*`;
      if (r.bold) chunk = `**${chunk}**`;
    }
    out += chunk;
  }
  return out;
}

function resolveImageRef(rawRef: string, assetLookup?: AssetLookup | null) {
  const ref = String(rawRef ?? "").trim().replace(/^\.\//, "");
  return assetLookup?.get(ref) ?? assetLookup?.get(ref.slice(ref.lastIndexOf("/") + 1)) ?? null;
}

export function parseInlineMarkdownToRuns(mdLine: Name, assetLookup: AssetLookup | null = null): Run[] {
  const src = String(mdLine ?? "");
  if (!src) return [];
  const runs: Run[] = [];
  let i = 0;

  const pushPlain = (text: string, marks: Marks = EMPTY_MARKS) => {
    if (text) runs.push({ type: "text", text, ...marks });
  };
  const nested = (text: string) => parseInlineMarkdownToRuns(text, assetLookup);

  while (i < src.length) {
    if (src.startsWith("![", i)) {
      const m = /^!\[((?:\\.|[^\]])*)\]\(([^)]+)\)/.exec(src.slice(i));
      if (m) {
        const meta = resolveImageRef(m[2], assetLookup);
        if (meta) runs.push(makeImageChip(meta, m[1].replace(/\\([\[\]])/g, "$1").trim()));
        i += m[0].length;
        continue;
      }
    }
    if (src.startsWith("**", i)) {
      const close = src.indexOf("**", i + 2);
      if (close > i + 2) {
        for (const r of nested(src.slice(i + 2, close))) runs.push(isChip(r) ? r : { ...r, bold: true });
        i = close + 2;
        continue;
      }
    }
    if (src.startsWith("~~", i)) {
      const close = src.indexOf("~~", i + 2);
      if (close > i + 2) {
        for (const r of nested(src.slice(i + 2, close))) runs.push(isChip(r) ? r : { ...r, strike: true });
        i = close + 2;
        continue;
      }
    }
    if (src.startsWith("<u>", i)) {
      const close = src.indexOf("</u>", i + 3);
      if (close > i + 3) {
        for (const r of nested(src.slice(i + 3, close))) runs.push(isChip(r) ? r : { ...r, underline: true });
        i = close + 4;
        continue;
      }
    }
    if (src[i] === "`") {
      const close = src.indexOf("`", i + 1);
      if (close > i + 1) {
        pushPlain(src.slice(i + 1, close), { ...EMPTY_MARKS, code: true });
        i = close + 1;
        continue;
      }
    }
    if (src[i] === "*" && src[i + 1] !== "*") {
      const close = src.indexOf("*", i + 1);
      if (close > i + 1) {
        for (const r of nested(src.slice(i + 1, close))) runs.push(isChip(r) ? r : { ...r, italic: true });
        i = close + 1;
        continue;
      }
    }
    if (src[i] === "[") {
      const m = /^\[((?:\\[\[\]]|[^\]])+)\]\(([^)]+)\)/.exec(src.slice(i));
      if (m) {
        pushPlain(m[1].replace(/\\([\[\]])/g, "$1"), { ...EMPTY_MARKS, link: m[2].trim() });
        i += m[0].length;
        continue;
      }
    }
    let next = src.length;
    for (const tok of ["![", "**", "~~", "<u>", "`", "*", "["]) {
      const idx = src.indexOf(tok, i + 1);
      if (idx !== -1 && idx < next) next = idx;
    }
    pushPlain(src.slice(i, next), EMPTY_MARKS);
    i = next;
  }

  return normalizeRuns(runs);
}

function escapeTableCell(md: string) {
  return md.replace(/\|/g, "\\|").replace(/\n/g, " ").trim() || " ";
}

export function serializeToMarkdown(doc: Partial<NoteDoc> | null | undefined, { imagePathPrefix = "assets/", includeTitle = false } = {}) {
  const blocks = doc?.blocks ?? [];
  const assetMap = computeOrderedAssets(blocks);
  const inline = (runs: RunList) => serializeRunsToMarkdown(runs, { assetMap, imagePathPrefix });
  const parts: string[] = [];
  const title = String(doc?.title ?? "").trim() || "Untitled Note";
  let listNum = 0;

  for (const b of blocks) {
    if (!b) continue;
    if (b.type !== "numbered") listNum = 0;
    const pad = "  ".repeat(Math.max(0, Math.min(4, Number(isTextBlock(b) && b.indent) || 0)));

    if (b.type === "paragraph") {
      const md = inline(b.children).trim();
      if (md) parts.push(md);
    } else if (b.type === "heading") {
      const lvl = Math.max(1, Math.min(6, Number(b.level) || 1));
      const md = inline(b.children).trim();
      if (md) parts.push(`${"#".repeat(lvl)} ${md}`);
    } else if (b.type === "bullet") {
      parts.push(`${pad}- ${inline(b.children)}`);
    } else if (b.type === "numbered") {
      listNum += 1;
      parts.push(`${pad}${listNum}. ${inline(b.children)}`);
    } else if (b.type === "check") {
      parts.push(`${pad}- [${b.checked ? "x" : " "}] ${inline(b.children)}`);
    } else if (b.type === "quote") {
      parts.push(inline(b.children).split("\n").map(l => `> ${l}`).join("\n"));
    } else if (b.type === "codeblock") {
      parts.push(`\`\`\`\n${runsPlainText(b.children).split(CHIP_CHAR).join("")}\n\`\`\``);
    } else if (b.type === "divider") {
      parts.push("---");
    } else if (b.type === "table") {
      const rows = b.rows ?? [];
      if (!rows.length) continue;
      const cols = Math.max(1, ...rows.map(r => r.length));
      const formatRow = (row: Run[][]) => `| ${Array.from({ length: cols }, (_, c) => escapeTableCell(inline(row[c] ?? []))).join(" | ")} |`;
      parts.push([
        formatRow(rows[0]),
        `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`,
        ...rows.slice(1).map(formatRow),
      ].join("\n"));
    }
    // A diagram is an inline image, so its code follows the block that holds it.
    for (const { image } of listImageChips([b])) {
      const code = mermaidCode(image.extra);
      if (code !== null) parts.push(fencedMermaid(code));
    }
  }

  let body = parts.join("\n\n");
  if (includeTitle && title && !/^#\s+/.test(body)) {
    body = body ? `# ${title}\n\n${body}` : `# ${title}`;
  }
  return body ? `${body}\n` : "";
}

export function parseMarkdownToBlocks(markdown: Name, assetLookup?: AssetLookup | null): Block[] {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  const inline = (text: string) => parseInlineMarkdownToRuns(text, assetLookup);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i += 1; continue; }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ id: makeBlockId(), type: "codeblock", children: normalizeRuns([{ text: codeLines.join("\n") }]) });
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push({ id: makeBlockId(), type: "divider" });
      i += 1;
      continue;
    }

    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|\s*[-:|\s]+\|$/.test(lines[i + 1].trim())) {
      const rows: Run[][][] = [];
      const parsePipeRow = (rowStr: string) =>
        rowStr.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => inline(c.trim()));
      rows.push(parsePipeRow(line));
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parsePipeRow(lines[i]));
        i += 1;
      }
      blocks.push({ id: makeBlockId(), type: "table", rows });
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ id: makeBlockId(), type: "heading", level: hMatch[1].length, children: inline(hMatch[2]) });
      i += 1;
      continue;
    }

    const chkMatch = /^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (chkMatch) {
      blocks.push({
        id: makeBlockId(),
        type: "check",
        indent: Math.min(4, Math.floor(chkMatch[1].length / 2)),
        checked: chkMatch[2].toLowerCase() === "x",
        children: inline(chkMatch[3]),
      });
      i += 1;
      continue;
    }

    const ulMatch = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (ulMatch) {
      blocks.push({ id: makeBlockId(), type: "bullet", indent: Math.min(4, Math.floor(ulMatch[1].length / 2)), children: inline(ulMatch[2]) });
      i += 1;
      continue;
    }

    const olMatch = /^(\s*)\d+\.\s+(.*)$/.exec(line);
    if (olMatch) {
      blocks.push({ id: makeBlockId(), type: "numbered", indent: Math.min(4, Math.floor(olMatch[1].length / 2)), children: inline(olMatch[2]) });
      i += 1;
      continue;
    }

    const qMatch = /^>\s?(.*)$/.exec(trimmed);
    if (qMatch) {
      blocks.push({ id: makeBlockId(), type: "quote", children: inline(qMatch[1]) });
      i += 1;
      continue;
    }

    const paraLines = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|[-*]\s|\d+\.\s|>\s|---+$|```|\|)/.test(lines[i].trim())) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ id: makeBlockId(), type: "paragraph", children: inline(paraLines.join(" ")) });
  }

  if (!blocks.length) {
    blocks.push({ id: makeBlockId(), type: "paragraph", children: [] });
  }
  return blocks;
}
