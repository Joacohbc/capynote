// Finds the addresses written in pasted text and marks them as links, shown as chips or not.
import { normalizeLinkTarget } from "@/document/links.ts";
import { isChip } from "@/document/runs.ts";
import { linkTitle } from "@/editor/sites.ts";
import type { RunInput } from "@/document/model.ts";

const ADDRESS = /(?<![\p{L}\p{N}_@/.-])(?:https?:\/\/|mailto:|www\.)[^\s<>"`\u200b\uFFFC]+/giu;
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const countOf = (text: string, character: string): number => text.split(character).length - 1;

/** Leaves out the punctuation of the sentence, but not a parenthesis that the address opened. */
function withoutPunctuation(address: string): string {
  let end = address.length;
  while (end > 0) {
    const last = address[end - 1];
    const opener = CLOSERS[last];
    const kept = address.slice(0, end);
    const isExtra = opener ? countOf(kept, last) > countOf(kept, opener) : /[.,;:!?'"*_~»”’…]/.test(last);
    if (!isExtra) break;
    end -= 1;
  }
  return address.slice(0, end);
}

/** The target of an address as written, with "www." completed; null when it is not one. */
export function addressTarget(address: string): string | null {
  const target = address.replace(/^(?=www\.)/i, "https://");
  if (/^(?:https?:\/\/|mailto:|https:\/\/www\.)$/i.test(target)) return null;
  return normalizeLinkTarget(target);
}

/** A link named by its address, or by `name` when the source gave it one. */
export function pastedLinkRun(link: string, { asChip, name = "", address = link }: { asChip: boolean; name?: string; address?: string }): Exclude<RunInput, { type: "chip" }> {
  if (!asChip) return { type: "text", text: name || address, link };
  return { type: "text", text: name || linkTitle(link), link, linkChip: {} };
}

function splitText(run: Exclude<RunInput, { type: "chip" }>, asChip: boolean): RunInput[] {
  const { text } = run;
  const out: RunInput[] = [];
  let from = 0;
  for (const match of text.matchAll(ADDRESS)) {
    // The address of a literal "[text](address)" stays as it was written.
    if (text.slice(0, match.index).endsWith("](")) continue;
    const address = withoutPunctuation(match[0]);
    const link = addressTarget(address);
    if (!link) continue;
    if (match.index > from) out.push({ ...run, text: text.slice(from, match.index) });
    out.push({ ...run, ...pastedLinkRun(link, { asChip, address }) });
    from = match.index + address.length;
  }
  if (!from) return [run];
  if (from < text.length) out.push({ ...run, text: text.slice(from) });
  return out;
}

/** Marks the addresses of `runs`. Links that already have a name of their own stay as text. */
export function linkAddresses(runs: readonly RunInput[], asChip: boolean): RunInput[] {
  return runs.flatMap((run): RunInput[] => {
    if (isChip(run) || run.code || run.linkChip) return [run];
    if (!run.link) return splitText(run, asChip);
    const isBare = addressTarget(run.text.trim()) !== null && !/\s/.test(run.text.trim());
    return isBare && asChip ? [{ ...run, ...pastedLinkRun(run.link, { asChip }) }] : [run];
  });
}
