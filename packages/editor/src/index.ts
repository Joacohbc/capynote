// Public entry point of the reusable note editor package.
import "@/theme.css";
import "@/print/print.css";

export { default as NoteEditor } from "@/NoteEditor.svelte";
export { default as Icon } from "@/ui/Icon.svelte";
export { default as IconButton } from "@/ui/IconButton.svelte";
export { default as PreferencesDialog } from "@/preferences/PreferencesDialog.svelte";
export { defaultCore, initCore, isCoreReady, limits, open, inspect, pack, assetBytes, bundleBytes, thresholdWarnings, checkArchiveSize } from "@/core.ts";
export { t, tn, setLang, getLang, resolveLang, createTranslator, translateMessage, translateError, LANGUAGES } from "@/i18n.ts";
export { createPreferences, followLanguage } from "@/preferences/preferences.ts";
export { createShortcuts, menuAccelerators, runFileShortcut } from "@/preferences/shortcuts.ts";
export { NOTE_EXTENSIONS, fileNameOf, hasNoteExtension, noteNameOf, stripNoteExtension } from "@/document/noteName.ts";
export { followFonts } from "@/preferences/fonts.ts";
export { followAppIcon, showTabIcon } from "@/preferences/appIcons.ts";
export { followTheme } from "@/preferences/themes.ts";
export { createMemoryHost, createFakeHistory } from "@/testing/memoryHost.ts";
export { hydrateDocJson, serializeDocJson, parseMetaJson, isReadOnlyVersion } from "@/document/docJson.ts";
export { thresholdWarnings as modelThresholdWarnings } from "@/document/formatLimits.ts";
export { normalizeLinkTarget } from "@/document/links.ts";
export { serializeToMarkdown, parseMarkdownToBlocks } from "@/document/markdown.ts";

export type * from "@/host.ts";
export type { AppIcon } from "@/preferences/appIcons.ts";
export type { Core } from "@/core.ts";
export type { Shortcuts } from "@/preferences/shortcuts.ts";
export type { FileShortcutHandlers } from "@/preferences/shortcuts.ts";

export type NoteEditorInstance = Pick<
  ReturnType<typeof import("@/NoteEditor.svelte").default>,
  "saveNow" | "save" | "saveAs" | "insertFiles" | "isDirty" | "isDisposed" | "discard"
>;
