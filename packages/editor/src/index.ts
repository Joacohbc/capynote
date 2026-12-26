// Public entry point of the reusable note editor package.
import "@/theme.css";
import "@/print.css";

export { default as NoteEditor } from "@/NoteEditor.svelte";
export { default as Icon } from "@/Icon.svelte";
export { default as IconButton } from "@/IconButton.svelte";
export { default as PreferencesDialog } from "@/PreferencesDialog.svelte";
export { defaultCore, initCore, isCoreReady, limits, open, inspect, pack, assetBytes, bundleBytes, thresholdWarnings, checkArchiveSize } from "@/core.ts";
export { t, tn, setLang, getLang, resolveLang, createTranslator, translateMessage, translateError, LANGUAGES } from "@/i18n.ts";
export { createPreferences, followLanguage } from "@/preferences.ts";
export { createShortcuts, menuAccelerators, runFileShortcut } from "@/shortcuts.ts";
export { NOTE_EXTENSIONS, fileNameOf, hasNoteExtension, noteNameOf, stripNoteExtension } from "@/noteName.ts";
export { followFonts } from "@/fonts.ts";
export { followAppIcon, showTabIcon } from "@/appIcons.ts";
export { followTheme } from "@/themes.ts";
export { createMemoryHost, createFakeHistory } from "@/testing/memoryHost.ts";
export {
  hydrateDocJson,
  normalizeLinkTarget,
  serializeDocJson,
  serializeToMarkdown,
  parseMarkdownToBlocks,
  parseMetaJson,
  isReadOnlyVersion,
  thresholdWarnings as modelThresholdWarnings,
} from "@/doc.ts";

export type * from "@/host.ts";
export type { AppIcon } from "@/appIcons.ts";
export type { Core } from "@/core.ts";
export type { Shortcuts } from "@/shortcuts.ts";
export type { FileShortcutHandlers } from "@/shortcuts.ts";

export type NoteEditorInstance = Pick<
  ReturnType<typeof import("@/NoteEditor.svelte").default>,
  "saveNow" | "save" | "saveAs" | "insertFiles" | "isDirty" | "isDisposed" | "discard"
>;
