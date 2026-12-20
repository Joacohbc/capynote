// Public entry point of the reusable note editor package.
import "@/theme.css";

export { default as NoteEditor } from "@/NoteEditor.svelte";
export { defaultCore, initCore, isCoreReady, limits, open, inspect, pack, assetBytes, bundleBytes, thresholdWarnings, checkArchiveSize } from "@/core.js";
export { t, tn, setLang, getLang, resolveLang, createTranslator } from "@/i18n.js";
export { createMemoryHost, createFakeHistory } from "@/testing/memoryHost.js";
export {
  hydrateDocJson,
  serializeDocJson,
  serializeToMarkdown,
  parseMarkdownToBlocks,
  parseMetaJson,
  isReadOnlyVersion,
  thresholdWarnings as modelThresholdWarnings,
} from "@/doc.js";
