// Public entry point of the reusable note editor package.
import "@/theme.css";

export { default as NoteEditor } from "@/NoteEditor.svelte";
export { default as Icon } from "@/Icon.svelte";
export { default as IconButton } from "@/IconButton.svelte";
export { default as PreferencesDialog } from "@/PreferencesDialog.svelte";
export { defaultCore, initCore, isCoreReady, limits, open, inspect, pack, assetBytes, bundleBytes, thresholdWarnings, checkArchiveSize } from "@/core.js";
export { t, tn, setLang, getLang, resolveLang, createTranslator, translateMessage, translateError, LANGUAGES } from "@/i18n.js";
export { createPreferences, followLanguage } from "@/preferences.js";
export { createShortcuts, menuAccelerators } from "@/shortcuts.js";
export { followFonts } from "@/fonts.js";
export { followTheme } from "@/themes.js";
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
