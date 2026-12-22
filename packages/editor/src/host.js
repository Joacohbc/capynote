// NoteHost contract between packages/editor and a host environment (web, desktop, capy).
// The editor only moves bytes through this object and never imports Tauri, disk, network or
// browser file APIs directly. Binaries are always Uint8Array/Blob, never base64 or JSON.
//
// @typedef {Object} NoteFile
// @property {string} path
// @property {Uint8Array} bytes
//
// @typedef {Object} PickedFile
// @property {string} name
// @property {Uint8Array} [bytes]
// @property {Blob} [blob] File or Blob picked by the host; large attachments stay as blobs until needed.
//
// @typedef {Object} StagedAsset
// @property {string} stagedName Opaque identifier the host uses to later read this binary.
// @property {number} [sizeBytes]
//
// @typedef {Object} ClipboardImage
// @property {Uint8Array} [bytes]
// @property {Blob} [blob]
// @property {string} [type]
// @property {string} [name]
//
// @typedef {Object} NoteHostHistory
// @property {() => Promise<HistoryStatus>} status Current commits, current/undo/redo ids and total.
// @property {(request: CheckpointRequest) => Promise<HistoryStatus>} checkpoint Saves a checkpoint.
// @property {(id: string) => Promise<JumpedNote>} jump Moves the note to a commit.
// @property {(id: string) => Promise<string|null>} [readDoc] `doc.json` of a commit without moving the note.
// @property {(id: string, names: string[]) => Promise<Array<{name: string, stagedName: string, sizeBytes: number}>>} [stageAssets] Stages assets of a commit under fresh names without moving the note. Per-attachment history needs both.
//
// @typedef {Object} HistoryStatus
// @property {Array<{id: string, message: string, time: number, trailers: Array<{key: string, value: string}>}>} commits
// @property {string|null} current
// @property {string|null} undo
// @property {string|null} redo
// @property {number} total
//
// @typedef {Object} CheckpointRequest
// @property {string} markdown
// @property {string} docJson
// @property {string} title
// @property {string} message
// @property {number} clockMs
// @property {Array<{name: string, stagedName?: string, bytes?: Uint8Array}>} assets Descriptors only; the host reuses staged bytes already in its staging.
// @property {Array<{key: string, value: string}>} [trailers] `Asset: <chip id>` marks the checkpoint of one attachment.
//
// @typedef {Object} JumpedNote
// @property {string} markdown
// @property {string|null} docJson
// @property {string} meta
// @property {string} title
// @property {number} sourceVersion
// @property {Array<{name: string, bytes: Uint8Array}>} assets
//
// @typedef {Object} NoteHostAction
// @property {string} id
// @property {string|((t: (text: string, params?: Object) => string) => string)} label
// @property {string} [title]
// @property {(context: {host: NoteHost, getDoc: () => Object, getMarkdown: () => string, save: () => Promise<void>, notice: (message: string) => void}) => void|Promise<void>} [run]
// @property {(context: Object) => void|Promise<void>} [onClick]
//
// @typedef {Object} NoteHost
// @property {Object} bytes
// @property {() => Promise<NoteFile|null>} bytes.openFile Returns the note to edit, or null for a new untitled note.
// @property {(file: {path?: string, bytes: Uint8Array, suggestedName?: string}) => Promise<{path?: string, version?: Object, cancelled?: boolean, history?: HistoryStatus}|null>} bytes.saveFile Writes a packed archive; returns `{cancelled: true}` when the user cancels instead of throwing.
// @property {(file: {name: string, bytes?: Uint8Array, blob?: Blob}) => Promise<StagedAsset>} bytes.stageAsset Stores a picked/pasted binary (bytes or blob, never both).
// @property {(stagedName: string) => Promise<Uint8Array>} bytes.readAsset Reads a previously staged binary.
// @property {(stagedName: string, maxBytes?: number) => Promise<Uint8Array>} [bytes.headOf] Reads only the leading bytes of a staged blob (large-image dimensions without copying it).
// @property {(stagedName: string) => Promise<string>} [bytes.urlFor] Object URL for a staged blob; the editor revokes it on close.
// @property {(options?: Object) => Promise<PickedFile[]|PickedFile|null>} bytes.pickFile Host file picker for media.
// @property {() => void|Promise<void>} [bytes.openCancelled] Lets the host discard caches or close a session when the open warnings dialog is cancelled.
// @property {Object} system
// @property {{readText?: () => Promise<string>, writeText?: (text: string) => Promise<void>, writeImage?: (image: Uint8Array|Blob|Promise<Blob>) => Promise<void>, readImage?: () => Promise<ClipboardImage|null>}} [system.clipboard] `readText` resolves to "" when there is no text and rejects when it cannot be read. `writeImage` takes a PNG, possibly pending, must start inside the click and rejects on failure.
// @property {(text: string, params?: Object) => string} system.t Translates Spanish source strings (hosts may override).
// @property {(message: string) => void|Promise<void>} system.notice Shows a short notice.
// @property {(request: {message: string, detail?: string, action?: string, cancel?: string}) => Promise<boolean>} [system.confirm] Host-native confirmation, used only when features.nativeConfirm is true.
// @property {(url: string) => void|Promise<void>} [system.openUrl] Opens an already-normalized http(s) or mailto URL (new tab with noopener in web, system browser on desktop/capy).
// @property {() => Promise<string[]>} [system.listFonts] Font families installed on this computer, to suggest them in Preferences; missing when the host cannot list them.
// @property {() => void|Promise<void>} [system.openCancelled] Alias for bytes.openCancelled.
// @property {"es"|"en"} [system.lang] UI language for host-translated views such as the history panel timestamps.
// @property {(title: string) => string} [system.defaultFilename] Optional host override for the suggested default `.capynote` filename; falls back to `t("sin-titulo.capynote")`.
// @property {(markdown: string, assets: Array<{stagedName: string, exportName: string}>) => string} [system.exportSelection] Rewrites the markdown copied from a selection (for example capy asset paths).
// @property {{write: (snapshot: string|null, assets?: Array<{key: string, name: string, sizeBytes?: number, stagedName?: string, bytes?: Uint8Array}>) => void|Promise<void>, read: () => Promise<string|null>, restoreAsset?: (descriptor: {key: string, name?: string}) => Promise<{stagedName: string, sizeBytes?: number}|string|null>}} [drafts] Draft persistence: write(snapshot, assets) persists referenced host assets before the snapshot on every debounced change and visibility/unload/destroy, write(null) clears the draft after a clean save or discard, read() loads on open and restoreAsset() restages a durable draft asset after a restart.
// @property {{history: boolean, clipboardImage: boolean, clipboardImageWrite?: boolean, nativeConfirm?: boolean}} features Capabilities; `clipboardImage` means reading an image and `clipboardImageWrite` copying one; history UI renders only when features.history is true.
// @property {NoteHostHistory} [history] Required only when features.history is true; never touched otherwise.
// @property {NoteHostAction[]} [actions] Extra toolbar buttons supplied by the host.
// @property {{load: () => Promise<void>, get: (key: string) => *, set: (key: string, value: *) => Promise<boolean>, reset: () => Promise<boolean>, subscribe: (listener: () => void) => () => void}} [preferences] Stored user preferences (see preferences.js): the editor shows its Preferences button and dialog only when the host provides this store. `get("language")` is null for the system language or a LANGUAGES id; `set` applies immediately, throws on unknown keys/values, resolves false when it could not be stored, and writes only known keys while keeping unknown stored keys.
export {};
