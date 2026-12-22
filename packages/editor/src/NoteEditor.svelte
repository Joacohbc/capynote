<script>
  import { onDestroy, onMount, tick } from "svelte";
  import ChipView from "@/ChipView.svelte";
  import Editor from "@/Editor.svelte";
  import HistoryPanel from "@/HistoryPanel.svelte";
  import Icon from "@/Icon.svelte";
  import IconButton from "@/IconButton.svelte";
  import PreferencesDialog from "@/PreferencesDialog.svelte";
  import Subbar from "@/Subbar.svelte";
  import Toolbar from "@/Toolbar.svelte";
  import WarningsDialog from "@/WarningsDialog.svelte";
  import { assetTrailers, readAssetVersion } from "@/assetHistory.js";
  import { createAssetStore } from "@/assetStore.js";
  import { isEditableDiagram, parseScene, sceneFile } from "@/excalidraw/source.js";
  import { importScene } from "@/excalidraw/importScene.js";
  import { mermaidCode } from "@/mermaid/source.js";
  import { createEditorToken } from "@/dom.js";
  import { defaultCore, initCore } from "@/core.js";
  import {
    hydrateDocJson,
    isReadOnlyVersion,
    listImageChips,
    makeBlockId,
    mediaOf,
    normalizeLinkTarget,
    parseMarkdownToBlocks,
    parseMetaJson,
    readImageDimensionsFromBytes,
    serializeDocJson,
    slugifyTitle,
  } from "@/doc.js";
  import { emptyHistoryStatus, normalizeHistoryStatus } from "@/history.js";
  import { mediaExtensions } from "@/doc.js";
  import { extensionOf, formatBytes, mimeFor } from "@/media.js";
  import { toPngBlob } from "@/imageCopy.js";
  import {
    buildPayload,
    checkpointRequestOf,
    collectPayloadAssets,
    packInputOf,
  } from "@/payload.js";
  import { inspectRequest, thresholdRequest } from "@/warnings.js";
  import { getLang, t as packageT } from "@/i18n.js";
  import { createShortcuts } from "@/shortcuts.js";

  let { host, core = defaultCore, clock = () => Date.now(), onDirtyChange = () => {} } = $props();

  // svelte-ignore state_referenced_locally
  const shortcuts = createShortcuts(host?.preferences);

  const tr = (text, params = null) => {
    const translate = host?.system?.t ?? host?.t;
    return typeof translate === "function" ? translate(text, params) : packageT(text, params);
  };
  const hostLang = $derived.by(() => {
    const fallback = getLang();
    return host?.lang ?? host?.system?.lang ?? fallback;
  });

  let limits = $state(null);
  let loading = $state(true);
  let error = $state("");
  let readOnly = $state(false);
  let title = $state("");
  let dirty = $state(false);
  let saving = $state(false);
  let documentDoc = $state(null);
  let filePath = $state(null);
  let editorState = $state({
    active: { type: "paragraph", level: 0, bold: false, italic: false, underline: false, strike: false, code: false, link: false },
    canUndo: false,
    canRedo: false,
    tableActive: false,
    tableWrap: "wrap",
    linkBar: null,
    chipBar: null,
  });
  let showAttachments = $state(false);
  let showHistory = $state(false);
  let showPreferences = $state(false);
  let historyAsset = $state.raw(null);
  let historyStatus = $state(null);
  let historyError = $state("");
  let pendingConfirm = $state(null);
  let preview = $state.raw(null);
  let player = $state(null);
  let attachmentItems = $state([]);
  let attachmentUrls = $state({});
  let codecNotices = $state({});
  let bigImages = $state(false);
  let annotateTools = $state.raw(null);
  let annotating = $state.raw(null);
  let annotationBusy = $state(false);
  let mermaidTools = $state.raw(null);
  let diagram = $state.raw(null);
  let excalidrawTools = $state.raw(null);
  let sceneSession = $state.raw(null);
  let sceneBusy = $state(false);
  let noteRoot = $state();

  let editorRef = $state(null);
  let pendingResolver = null;
  let assetStore = null;
  const editorToken = createEditorToken();
  let meta = {};
  let sourceVersion = 3;
  let fileVersion = null;
  let savedJson = "";
  let checkpointJson = "";
  let bundle = null;
  let lastAction = "Editar";
  let assetCheckpoint = null;
  let changeTimer = null;
  let draftTimer = null;
  let draftPending = false;
  let draftSeq = 0;
  let draftChain = Promise.resolve();
  let discarded = false;
  let inFlightSave = null;
  let lastHistoryErrorNotice = "";
  let disposed = false;
  let annotationDirty = false;
  let diagramOpening = false;

  const fileStem = $derived(((filePath ?? "").split("/").pop() ?? "").replace(/\.capynote$/i, ""));
  const historyAvailable = $derived(host?.features?.history === true && Boolean(host?.history) && !readOnly);
  const assetHistoryAvailable = $derived(historyAvailable && Boolean(host.history.readDoc && host.history.stageAssets));
  const hostActions = $derived(Array.isArray(host?.actions) ? host.actions : []);
  const codecNoticeList = $derived([...new Set(Object.values(codecNotices).filter(Boolean))]);
  const playerNotice = $derived(player?.name && codecNotices[player.name] ? tr(codecNotices[player.name]) : "");

  function notice(message) {
    const notify = host?.notice ?? host?.system?.notice;
    Promise.resolve(notify?.(message)).catch(() => {});
  }

  async function refreshCodecNotices(names = []) {
    if (typeof host?.codecNotice !== "function") return;
    const unique = [...new Set((names ?? []).filter(Boolean))];
    const entries = {};
    for (const name of unique) {
      try {
        const message = await host.codecNotice(name);
        if (message) entries[name] = message;
      } catch {}
    }
    codecNotices = entries;
  }

  async function noticeForMedia(name) {
    if (!name || typeof host?.codecNotice !== "function" || codecNotices[name]) return;
    try {
      const message = await host.codecNotice(name);
      if (message) codecNotices = { ...codecNotices, [name]: message };
    } catch {}
  }

  function askConfirm(request) {
    const confirm = host?.confirm ?? host?.system?.confirm;
    if (host?.features?.nativeConfirm && typeof confirm === "function") {
      return confirm(request);
    }
    return new Promise((resolve) => {
      pendingResolver = resolve;
      pendingConfirm = request;
    });
  }

  function resolveDialog(ok) {
    const resolve = pendingResolver;
    pendingResolver = null;
    pendingConfirm = null;
    resolve?.(ok);
  }

  function confirmWarnings(warnings) {
    if (!warnings?.length) return Promise.resolve(true);
    return askConfirm(thresholdRequest(warnings, tr));
  }

  function confirmInspect(info) {
    return askConfirm(inspectRequest(info, tr));
  }

  function currentDoc() {
    const fallback = fileStem || tr("sin-titulo");
    return editorRef?.getDoc(title, fallback) ?? {
      title: title.trim() || fallback,
      blocks: [],
    };
  }

  function updateDirty(change) {
    const before = isDirty();
    change();
    if (isDirty() === before) return;
    try {
      onDirtyChange(!before);
    } catch {}
  }

  function setDirty(value) {
    updateDirty(() => { dirty = Boolean(value); });
  }

  /** Drawn but not applied annotations are unsaved work too: closing must ask before losing them. */
  function setAnnotationDirty(value) {
    updateDirty(() => { annotationDirty = value; });
  }

  function draftsHook() {
    if (host?.drafts && (typeof host.drafts.write === "function" || typeof host.drafts.read === "function")) {
      return host.drafts;
    }
    const legacy = host?.system?.draft;
    if (legacy) {
      return {
        write: (snapshot) => legacy.save?.(snapshot),
        read: () => legacy.load?.(),
      };
    }
    return null;
  }

  function draftData(docOverride = null) {
    if (!limits) return null;
    const doc = docOverride ?? (editorRef ? currentDoc() : null);
    if (!doc) return null;
    const descriptors = [];
    const hostAssets = [];
    for (const asset of collectPayloadAssets(doc)) {
      const record = assetStore?.recordOf(asset.stagedName);
      if (!record) continue;
      if (record.kind === "archive") {
        descriptors.push({
          exportName: asset.exportName,
          kind: "archive",
          assetName: record.name,
          archivePath: record.archivePath ?? `assets/${record.name}`,
          index: record.index,
          sizeBytes: record.sizeBytes,
        });
        continue;
      }
      const key = record.kind === "memory"
        ? (record.hostStagedName ?? record.stagedName)
        : (record.stagedName ?? asset.stagedName);
      if (!key) continue;
      descriptors.push({
        exportName: asset.exportName,
        kind: "host",
        assetName: record.name,
        key,
        sizeBytes: record.sizeBytes,
      });
      hostAssets.push({
        key,
        name: record.name,
        sizeBytes: record.sizeBytes,
        ...(record.kind === "memory" && !record.hostStagedName && record.bytes ? { bytes: record.bytes } : {}),
      });
    }
    const snapshot = JSON.stringify({
      version: 2,
      title: title.trim(),
      docJson: serializeDocJson(doc),
      meta: JSON.stringify(meta ?? {}),
      sourceVersion,
      fileVersion,
      assets: descriptors,
    });
    return { snapshot, hostAssets };
  }

  function flushDraftOnDestroying(doc) {
    if (discarded || !draftPending) return;
    const fallback = fileStem || tr("sin-titulo");
    const data = draftData({ ...doc, title: title.trim() || fallback });
    if (data) void writeDraftNow(data);
  }

  function clearDraftTimer() {
    clearTimeout(draftTimer);
    draftTimer = null;
  }

  function enqueueDraftWrite(snapshot, hostAssets = null) {
    const seq = ++draftSeq;
    const run = async () => {
      if (seq !== draftSeq) return;
      const drafts = draftsHook();
      if (!drafts?.write || discarded && snapshot !== null) return;
      try {
        await drafts.write(snapshot, snapshot === null ? undefined : hostAssets ?? undefined);
      } catch {}
    };
    draftChain = draftChain.then(run, run);
    return draftChain;
  }

  async function writeDraftNow(data = null) {
    clearDraftTimer();
    const drafts = draftsHook();
    if (!drafts?.write) return;
    draftPending = false;
    const payload = data ?? draftData();
    if (!payload) return;
    await enqueueDraftWrite(payload.snapshot, payload.hostAssets);
  }

  async function clearDraftStorage() {
    clearDraftTimer();
    draftPending = false;
    const drafts = draftsHook();
    if (!drafts?.write) return;
    await enqueueDraftWrite(null, null);
  }

  function scheduleDraft() {
    const drafts = draftsHook();
    if (!drafts?.write || readOnly || discarded) return;
    draftPending = true;
    clearDraftTimer();
    draftTimer = setTimeout(() => { void writeDraftNow(); }, 700);
  }

  function flushPendingDraft() {
    if (discarded || !draftPending) return;
    void writeDraftNow();
  }

  function rawChipRefCounts(docJson) {
    try {
      const parsed = JSON.parse(docJson);
      let chips = 0;
      let files = 0;
      const visitNodes = (nodes) => {
        for (const node of Array.isArray(nodes) ? nodes : []) {
          if (node?.type === "chip" || node?.type === "image") {
            chips += 1;
            if (Array.isArray(node.files)) files += node.files.length;
          }
        }
      };
      for (const block of Array.isArray(parsed?.blocks) ? parsed.blocks : []) {
        if (block?.type === "table" && Array.isArray(block.rows)) {
          for (const row of block.rows) for (const cell of Array.isArray(row) ? row : []) visitNodes(cell);
        } else {
          visitNodes(block?.children ?? block?.runs);
        }
      }
      return { chips, files };
    } catch {
      return { chips: -1, files: -1 };
    }
  }

  async function restoreDraft() {
    const drafts = draftsHook();
    if (!drafts?.read || readOnly || !assetStore) return false;
    let raw;
    try {
      raw = await drafts.read();
    } catch {
      return false;
    }
    if (!raw || typeof raw !== "string") return false;
    let snapshot;
    try {
      snapshot = JSON.parse(raw);
    } catch {
      return false;
    }
    if (!snapshot || typeof snapshot !== "object" || typeof snapshot.docJson !== "string") return false;
    if (snapshot.fileVersion && fileVersion && JSON.stringify(snapshot.fileVersion) !== JSON.stringify(fileVersion)) {
      const restore = await askConfirm({
        kind: "draft",
        message: tr("La nota cambió en el disco"),
        detail: tr("El borrador corresponde a otra versión de la nota."),
        action: tr("Restaurar borrador"),
        cancel: tr("Descartar borrador"),
      });
      if (!restore) {
        await clearDraftStorage();
        return false;
      }
    }
    let lookup;
    if (Array.isArray(snapshot.assets)) {
      lookup = new Map();
      for (const descriptor of snapshot.assets) {
        if (!descriptor || typeof descriptor.exportName !== "string") return false;
        let stagedName = null;
        let record = null;
        if (descriptor.kind === "archive") {
          const match = assetStore.resolveArchive({
            index: descriptor.index,
            assetName: descriptor.assetName,
            archivePath: descriptor.archivePath,
          });
          if (!match) return false;
          stagedName = match.stagedName;
          record = match.record;
        } else if (descriptor.kind === "host") {
          const key = descriptor.key;
          if (!key) return false;
          record = assetStore.recordOf(key);
          if (record) stagedName = key;
          if (!stagedName && typeof host?.drafts?.restoreAsset === "function") {
            let restored = null;
            try { restored = await host.drafts.restoreAsset({ key, name: descriptor.assetName }); } catch {}
            const restoredName = typeof restored === "string" ? restored : restored?.stagedName;
            const sizeBytes = Number(restored?.sizeBytes) || Number(descriptor.sizeBytes) || 0;
            if (restoredName) {
              assetStore.addStaged({ stagedName: restoredName, assetName: descriptor.assetName, sizeBytes });
              stagedName = restoredName;
              record = assetStore.recordOf(stagedName);
            }
          }
          if (!stagedName && typeof host?.bytes?.readAsset === "function") {
            try {
              const bytes = await host.bytes.readAsset(key);
              if (typeof host.bytes.stageAsset === "function") {
                const staged = await host.bytes.stageAsset({ name: descriptor.assetName, bytes });
                const restoredName = typeof staged === "string" ? staged : staged?.stagedName;
                const sizeBytes = Number(staged?.sizeBytes) || bytes.byteLength;
                if (restoredName) {
                  assetStore.addStaged({ stagedName: restoredName, assetName: descriptor.assetName, sizeBytes });
                  stagedName = restoredName;
                  record = assetStore.recordOf(stagedName);
                }
              } else {
                stagedName = key;
                record = assetStore.recordOf(stagedName);
              }
            } catch {}
          }
        }
        if (!stagedName) return false;
        const entry = {
          assetName: descriptor.assetName || record?.name || "file",
          stagedName,
          relPath: stagedName,
          width: 0,
          height: 0,
          sizeBytes: Number(descriptor.sizeBytes) || record?.sizeBytes || 0,
        };
        lookup.set(`assets/${descriptor.exportName}`, entry);
        if (descriptor.assetName && !lookup.has(descriptor.assetName)) lookup.set(descriptor.assetName, entry);
      }
    } else {
      lookup = assetStore.lookup();
    }
    let doc;
    try {
      doc = hydrateDocJson(snapshot.docJson, lookup);
    } catch {
      return false;
    }
    const expected = rawChipRefCounts(snapshot.docJson);
    const hydratedFiles = listImageChips(doc.blocks).reduce((total, chip) => total + (chip.image.files?.length ?? 0), 0);
    if (expected.chips >= 0 && (listImageChips(doc.blocks).length !== expected.chips || hydratedFiles !== expected.files)) {
      return false;
    }
    if (typeof snapshot.meta === "string") {
      const parsed = parseMetaJson(snapshot.meta);
      if (Object.keys(parsed).length) meta = parsed;
    }
    if (snapshot.sourceVersion != null && Number.isFinite(Number(snapshot.sourceVersion))) {
      sourceVersion = Number(snapshot.sourceVersion);
    }
    title = typeof snapshot.title === "string" ? snapshot.title : (doc.title !== "Untitled Note" ? doc.title : title);
    documentDoc = { title: doc.title, blocks: doc.blocks };
    await tick();
    checkpointJson = serializeDocJson(currentDoc());
    setDirty(serializeDocJson(currentDoc()) !== savedJson);
    return true;
  }

  function onEdit(label) {
    if (readOnly) return;
    lastAction = label;
    setDirty(true);
    scheduleDraft();
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => { flush().catch(() => {}); }, 700);
  }

  async function payloadFor(doc) {
    const payload = buildPayload(doc, { meta, sourceVersion, limits });
    const bytes = [];
    for (const asset of payload.assets) bytes.push(await assetStore.bytesOf(asset.stagedName));
    return { payload, bytes };
  }

  function notifyHistoryError(message) {
    if (!message || message === lastHistoryErrorNotice) return;
    lastHistoryErrorNotice = message;
    notice(tr("historial: {error}", { error: message }));
  }

  function clearHistoryError() {
    historyError = "";
    lastHistoryErrorNotice = "";
  }

  async function flush() {
    clearTimeout(changeTimer);
    if (!editorRef || !assetStore || !limits || readOnly) return;
    const doc = currentDoc();
    const json = serializeDocJson(doc);
    setDirty(json !== savedJson);
    if (!historyAvailable || json === checkpointJson) {
      assetCheckpoint = null;
      return;
    }
    const request = checkpointRequestOf(doc, { meta, sourceVersion, limits, message: assetCheckpoint?.message ?? lastAction, clockMs: clock() });
    const assets = request.assets.map((asset) => ({
      name: asset.exportName,
      stagedName: assetStore.stagedNameFor(asset.stagedName),
    }));
    try {
      const next = await host.history.checkpoint({
        markdown: request.markdown,
        docJson: request.docJson,
        title: request.title,
        message: request.message,
        clockMs: request.clockMs,
        assets,
        ...(assetCheckpoint ? { trailers: assetCheckpoint.trailers } : {}),
      });
      assetCheckpoint = null;
      checkpointJson = json;
      clearHistoryError();
      historyStatus = normalizeHistoryStatus(next);
    } catch (err) {
      historyError = String(err);
      notifyHistoryError(historyError);
    }
  }

  /** Changes one attachment in its own checkpoint, so its versions can be found and restored. */
  async function editAsset(item, image, message) {
    await flush();
    if (disposed) return;
    if (!editorRef?.replaceChipImage(item.el, image)) throw new Error("the chip is gone");
    assetCheckpoint = { message, trailers: item.id ? assetTrailers(item.id) : [] };
    await flush();
  }

  async function refreshHistory() {
    if (!historyAvailable || !host?.history) return;
    try {
      historyStatus = normalizeHistoryStatus(await host.history.status());
      clearHistoryError();
    } catch (err) {
      historyError = String(err);
      historyStatus = emptyHistoryStatus();
      notifyHistoryError(historyError);
    }
  }

  async function mediaDataFor(stagedName) {
    const url = await assetStore.urlFor(stagedName);
    const record = assetStore.recordOf(stagedName);
    if (record && mediaOf(record.name || "") !== "image") return { url, dims: { width: 0, height: 0 } };
    try {
      const head = await assetStore.headOf(stagedName, 65536);
      const dims = readImageDimensionsFromBytes(head, extensionOf(record?.name ?? stagedName));
      return { url, dims };
    } catch {
      return { url, dims: { width: 0, height: 0 } };
    }
  }

  function isBlobLike(value) {
    return Boolean(value)
      && typeof value === "object"
      && typeof value.slice === "function"
      && typeof value.arrayBuffer === "function"
      && typeof value.size === "number";
  }

  async function headBytesOf({ bytes, blob, headBytes }) {
    if (headBytes instanceof Uint8Array) return headBytes;
    if (bytes instanceof Uint8Array) return bytes.subarray(0, 65536);
    if (isBlobLike(blob)) return new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    return new Uint8Array();
  }

  async function stageFile({ name, bytes, blob, sizeBytes: declaredSize, headBytes }) {
    const payload = isBlobLike(blob) ? { blob } : { bytes };
    const staged = await host.bytes.stageAsset({ name, ...payload });
    const stagedName = typeof staged === "string" ? staged : staged?.stagedName;
    if (!stagedName) throw new Error("el host no devolvió stagedName");
    const fallbackSize = Number(declaredSize) || bytes?.byteLength || (isBlobLike(blob) ? blob.size : 0);
    const sizeBytes = Number(typeof staged === "object" ? staged?.sizeBytes : undefined) || fallbackSize;
    assetStore.addStaged({ stagedName, assetName: name, sizeBytes });
    await noticeForMedia(name);
    const dims = mediaOf(name) === "image"
      ? readImageDimensionsFromBytes(await headBytesOf({ bytes, blob, headBytes }), extensionOf(name))
      : { width: 0, height: 0 };
    return { stagedName, sizeBytes, dims };
  }

  async function pickFiles() {
    const ext = mediaExtensions();
    const picked = await host.bytes.pickFile({
      multiple: true,
      kind: "media",
      title: tr("Insertar imágenes, video o audio"),
      filters: [
        { name: tr("Imágenes, video y audio"), extensions: [...ext.all, "excalidraw"] },
        { name: tr("Imágenes"), extensions: ext.image },
        { name: tr("Video"), extensions: ext.video },
        { name: tr("Audio"), extensions: ext.audio },
        { name: tr("Dibujos de Excalidraw"), extensions: ["excalidraw"] },
      ],
    });
    if (!picked) return [];
    return Array.isArray(picked) ? picked : [picked];
  }

  function readClipboardImage() {
    if (host?.features?.clipboardImage !== true) return null;
    return host?.system?.clipboard?.readImage?.() ?? null;
  }

  function readText() {
    return host?.system?.clipboard?.readText?.() ?? Promise.reject(new Error("clipboard text is unavailable"));
  }

  function canCopyImage() {
    return host?.features?.clipboardImageWrite === true && typeof host?.system?.clipboard?.writeImage === "function";
  }

  /** Browsers only allow the clipboard write inside the click, so it receives a pending PNG. */
  function copyImage(item) {
    if (!item) return;
    const png = assetStore.bytesOf(item.staged).then((bytes) => toPngBlob({
      bytes,
      type: mimeFor(assetStore.recordOf(item.staged)?.name ?? item.name),
      width: item.imageWidth,
      height: item.imageHeight,
    }));
    png.catch(() => {});
    let written;
    try {
      written = Promise.resolve(host.system.clipboard.writeImage(png));
    } catch (cause) {
      written = Promise.reject(cause);
    }
    written.then(() => notice(tr("Imagen copiada")), () => notice(tr("No se pudo copiar la imagen")));
  }

  async function annotate(item) {
    if (!item || readOnly || annotating || annotationBusy) return;
    annotationBusy = true;
    try {
      // Pending changes get their checkpoint first, so the replacement warning knows about it.
      await flush();
      annotateTools ??= await import("@/annotate/index.js");
      const session = await annotateTools.openAnnotation(item, (stagedName) => assetStore.bytesOf(stagedName));
      if (disposed) return;
      if (!session) {
        notice(tr("Esta versión no puede editar las anotaciones de esta imagen"));
        return;
      }
      preview = null;
      player = null;
      annotating = session;
    } catch {
      notice(tr("No se pudo abrir la imagen"));
    } finally {
      annotationBusy = false;
    }
  }

  function closeAnnotator() {
    annotating = null;
    setAnnotationDirty(false);
    editorRef?.focusRoot();
  }

  async function cancelAnnotation() {
    const discard = !annotationDirty || (await askConfirm({
      kind: "discardAnnotation",
      message: tr("¿Descartar las anotaciones?"),
      action: tr("Descartar"),
      cancel: tr("Seguir anotando"),
      danger: true,
    }));
    if (discard) closeAnnotator();
  }

  /** Pixelating and cropping replace the original, but history keeps every earlier version. */
  function confirmReplacingOriginal() {
    const hasCheckpoints = historyAvailable ? historyStatus?.total > 0 : Boolean(bundle);
    return askConfirm({
      kind: "replaceOriginal",
      message: tr("¿Reemplazar la imagen original?"),
      detail: [
        tr("Lo pixelado o recortado no se podrá recuperar desde esta imagen."),
        ...(hasCheckpoints ? [tr("Los checkpoints anteriores de la nota todavía contienen la imagen original.")] : []),
      ].join("\n"),
      action: tr("Reemplazar"),
      cancel: tr("Seguir anotando"),
      danger: true,
    });
  }

  async function applyAnnotation(state, changed) {
    if (!changed) return closeAnnotator();
    annotationBusy = true;
    try {
      if (annotateTools.hidesContent(state.edits) && !(await confirmReplacingOriginal())) return;
      const session = annotating;
      const image = await annotateTools.annotatedImage(session, state, { stageFile, confirmFiles: editorRef.confirmFiles });
      if (disposed || !image) return;
      await editAsset(session.item, image, tr("Editar imagen #{n}", { n: session.item.n }));
      if (!disposed) closeAnnotator();
    } catch {
      notice(tr("No se pudieron aplicar las anotaciones"));
    } finally {
      annotationBusy = false;
    }
  }

  async function loadMermaid() {
    mermaidTools ??= await import("@/mermaid/index.js");
    return mermaidTools;
  }

  const buildDiagram = (code, confirmFiles, item = null) => mermaidTools.diagramImage(code, { element: noteRoot, item, stageFile, confirmFiles });

  /** Chip image for pasted code; undefined when it is not a diagram, null when the user declines. */
  async function diagramFrom(code, confirmFiles) {
    try {
      await loadMermaid();
      return await buildDiagram(code, confirmFiles);
    } catch {
      return undefined;
    }
  }

  async function editDiagram(item) {
    if (readOnly || diagram || sceneSession || annotationBusy || sceneBusy || diagramOpening) return;
    const code = mermaidCode(item?.extra);
    if (code !== null) {
      diagramOpening = true;
      try {
        await loadMermaid();
      } catch {
        if (!disposed) notice(tr("No se pudo abrir el diagrama"));
        return;
      } finally {
        diagramOpening = false;
      }
      if (disposed) return;
      preview = null;
      player = null;
      diagram = { item, code };
      return;
    }
    const file = sceneFile(item);
    if (!file) return;
    diagramOpening = true;
    try {
      const bytes = await assetStore.bytesOf(file.stagedName);
      if (disposed) return;
      const text = new TextDecoder().decode(bytes);
      // A note can come from anyone, so its scenes are cleaned like imported ones; an empty one stays editable.
      const scene = importScene(text) ?? parseScene(text);
      if (!scene) {
        notice(tr("No se pudo abrir el diagrama"));
        return;
      }
      await loadExcalidraw();
      if (disposed) return;
      preview = null;
      player = null;
      sceneSession = { item, scene };
    } catch {
      if (!disposed) notice(tr("No se pudo abrir el diagrama"));
    } finally {
      diagramOpening = false;
    }
  }

  /** Opens the shapes of a Mermaid diagram as a drawing that replaces it when applied. */
  async function convertDiagram(item) {
    if (readOnly || diagram || sceneSession || annotationBusy || sceneBusy || diagramOpening) return;
    const code = mermaidCode(item?.extra);
    if (code === null) return;
    diagramOpening = true;
    try {
      const [mermaid, excalidraw] = await Promise.all([loadMermaid(), loadExcalidraw()]);
      // Without the colors of the note: Excalidraw draws on white and adapts them to its own theme.
      const { svg } = await mermaid.renderDiagram(code);
      const scene = excalidraw.sceneFromMermaid(svg);
      if (disposed) return;
      preview = null;
      player = null;
      sceneSession = { item, scene, isApplied: false };
    } catch {
      if (!disposed) notice(tr("No se pudo convertir el diagrama"));
    } finally {
      diagramOpening = false;
    }
  }

  function closeDiagram() {
    diagram = null;
    setAnnotationDirty(false);
    editorRef?.focusRoot();
  }

  function confirmDiscardDiagram() {
    return askConfirm({
      kind: "discardDiagram",
      message: tr("¿Descartar los cambios del diagrama?"),
      action: tr("Descartar"),
      cancel: tr("Seguir editando"),
      danger: true,
    });
  }

  async function cancelDiagram() {
    const discard = !annotationDirty || (await confirmDiscardDiagram());
    if (discard) closeDiagram();
  }

  async function applyDiagram(code) {
    const { item } = diagram;
    if (code === diagram.code) return closeDiagram();
    annotationBusy = true;
    try {
      const image = await buildDiagram(code, editorRef.confirmFiles, item);
      if (disposed || !image) return;
      await editAsset(item, image, tr("Editar imagen #{n}", { n: item.n }));
      if (!disposed) closeDiagram();
    } catch {
      notice(tr("No se pudo guardar el diagrama"));
    } finally {
      annotationBusy = false;
    }
  }

  async function loadExcalidraw() {
    excalidrawTools ??= await import("@/excalidraw/index.js");
    return excalidrawTools;
  }

  async function importExcalidraw(text, baseName, confirmFiles) {
    const scene = importScene(text);
    if (!scene) return null;
    const tools = await loadExcalidraw();
    const exported = await tools.exportStoredScene(scene);
    if (!exported) return null;
    return tools.sceneImage(exported, { baseName, stageFile, confirmFiles });
  }

  async function drawDiagram() {
    if (readOnly || sceneSession || sceneBusy || diagramOpening) return;
    const insertion = editorRef?.beginChipInsertion();
    if (!insertion) return;
    diagramOpening = true;
    try {
      await loadExcalidraw();
    } catch {
      if (!disposed) notice(tr("No se pudo abrir el diagrama"));
      return;
    } finally {
      diagramOpening = false;
    }
    if (disposed) return;
    preview = null;
    player = null;
    sceneSession = { insertion, scene: null };
  }

  function closeScene() {
    sceneSession = null;
    setAnnotationDirty(false);
    editorRef?.focusRoot();
  }

  async function cancelScene() {
    const discard = !annotationDirty || (await confirmDiscardDiagram());
    if (discard) closeScene();
  }

  async function applyScene(exported) {
    const session = sceneSession;
    if (!session) return;
    if (!exported) {
      if (session.item) {
        notice(tr("El diagrama está vacío"));
        return;
      }
      return closeScene();
    }
    if (sceneBusy) return;
    sceneBusy = true;
    try {
      if (session.item) {
        const image = await excalidrawTools.sceneImage(exported, { item: session.item, stageFile, confirmFiles: editorRef.confirmFiles });
        if (disposed || !image) return;
        await editAsset(session.item, image, tr("Editar imagen #{n}", { n: session.item.n }));
        if (!disposed) closeScene();
        return;
      }
      const image = await excalidrawTools.sceneImage(exported, { stageFile, confirmFiles: session.insertion.confirmFiles });
      if (disposed || !image) return;
      if (!session.insertion.insert(image)) {
        notice(tr("No se pudo insertar el diagrama"));
        return;
      }
      if (!disposed) closeScene();
    } catch {
      if (!disposed) notice(tr("No se pudo guardar el diagrama"));
    } finally {
      sceneBusy = false;
    }
  }

  function onChipActivate(info) {
    preview = null;
    player = info;
  }

  function closePlayer() {
    player = null;
    editorRef?.focusRoot();
  }

  function toggleAttachments() {
    showHistory = false;
    showAttachments = !showAttachments;
    if (!showAttachments) return;
    attachmentItems = editorRef?.listAttachments() ?? [];
    for (const item of attachmentItems) {
      if (item.paste) continue;
      void noticeForMedia(item.name);
      assetStore.urlFor(item.staged)
        .then((url) => { attachmentUrls = { ...attachmentUrls, [item.staged]: url }; })
        .catch(() => {});
    }
  }

  function revealAttachment(item) {
    showAttachments = false;
    editorRef?.revealItem(item);
  }

  function toggleHistory() {
    showAttachments = false;
    historyAsset = null;
    showHistory = !showHistory;
  }

  function showAssetHistory(item) {
    if (!item) return;
    showAttachments = false;
    historyAsset = item;
    showHistory = true;
  }

  async function restoreAsset(commitId) {
    showHistory = false;
    try {
      const version = await readAssetVersion(host.history, commitId, historyAsset.id);
      const item = editorRef?.listAttachments().find(({ id }) => id === historyAsset.id);
      if (disposed) return;
      if (!version || !item) return notice(tr("Esa versión de la imagen no está disponible"));
      for (const { stagedName, name, sizeBytes } of version.staged) assetStore.addStaged({ stagedName, assetName: name, sizeBytes });
      await editAsset(item, version.image, tr("Restaurar imagen #{n}", { n: item.n }));
    } catch (err) {
      notice(tr("historial: {error}", { error: err?.message ?? String(err) }));
    }
  }

  async function jump(id) {
    showHistory = false;
    if (!historyAvailable) return;
    try {
      await flush();
      const contents = await host.history.jump(id);
      if (contents?.assets) {
        for (const asset of contents.assets) {
          const bytes = asset.bytes instanceof Uint8Array ? asset.bytes : new Uint8Array(asset.bytes);
          assetStore.addMemory(asset.name, bytes, asset.stagedName ?? null);
        }
        await refreshCodecNotices(contents.assets.map((asset) => asset.name));
      }
      const lookup = assetStore.lookup();
      const doc = contents?.docJson
        ? hydrateDocJson(contents.docJson, lookup)
        : { title: contents?.title ?? "", blocks: parseMarkdownToBlocks(contents?.markdown ?? "", lookup) };
      if (contents?.sourceVersion) sourceVersion = Number(contents.sourceVersion);
      title = contents?.title || (doc.title !== "Untitled Note" ? doc.title : "") || fileStem;
      readOnly = Boolean(contents?.readOnlyReason)
        || Number(contents?.sourceVersion) > limits.maxDocVersion
        || isReadOnlyVersion(contents?.docJson, contents?.meta);
      documentDoc = { title: doc.title, blocks: doc.blocks };
      await tick();
      checkpointJson = serializeDocJson(currentDoc());
      if (!readOnly) await refreshHistory();
      setDirty(true);
      scheduleDraft();
    } catch (err) {
      notice(tr("historial: {error}", { error: String(err) }));
    }
  }

  function defaultFilenameFor(doc) {
    const hook = host?.system?.defaultFilename ?? host?.defaultFilename;
    if (typeof hook === "function") {
      const custom = hook(doc?.title ?? "", tr);
      if (typeof custom === "string" && custom.trim()) return custom.trim();
    } else if (typeof hook === "string" && hook.trim()) {
      return hook.trim();
    }
    const rawTitle = title.trim() || fileStem || String(doc?.title ?? "").trim();
    if (rawTitle && rawTitle !== tr("sin-titulo")) return `${slugifyTitle(rawTitle)}.capynote`;
    return tr("sin-titulo.capynote");
  }

  function openUrl(url) {
    const open = host?.system?.openUrl ?? host?.openUrl;
    if (typeof open !== "function") return;
    return open(url);
  }

  function openSceneLink(url) {
    const target = normalizeLinkTarget(url);
    if (!target) return;
    openUrl(target);
  }

  function exportSelection(markdown, assets) {
    const hook = host?.system?.exportSelection ?? host?.exportSelection;
    if (typeof hook !== "function") return markdown;
    const next = hook(markdown, assets);
    return typeof next === "string" ? next : markdown;
  }

  async function performSave({ asNew = false } = {}) {
    if (loading) throw new Error(tr("la nota todavía se está cargando"));
    if (error) throw new Error(error);
    if (readOnly) throw new Error(tr("la nota está en solo lectura"));
    if (!editorRef || !limits) throw new Error(tr("la nota no está lista para guardar"));
    saving = true;
    try {
      // The saved bundle includes the last edits, even when saving beats the checkpoint delay.
      await flush();
      const doc = currentDoc();
      const { payload, bytes: assetData } = await payloadFor(doc);
      const input = packInputOf(payload, clock());
      let bundleToPack = bundle ?? undefined;
      if (historyAvailable && typeof host?.history?.export === "function") {
        try {
          const exported = await host.history.export();
          if (exported) bundleToPack = exported instanceof Uint8Array ? exported : new Uint8Array(exported);
        } catch (err) {
          const message = err?.message ?? String(err);
          const proceed = await askConfirm({
            kind: "historyExport",
            message: tr("No se pudo actualizar el historial"),
            detail: tr("historial: {error}", { error: message }),
            action: tr("Guardar sin historial"),
            cancel: tr("Cancelar"),
            danger: true,
          });
          if (!proceed) throw new Error(tr("historial: {error}", { error: message }));
          notice(tr("historial: {error}", { error: message }));
          bundleToPack = bundle ?? undefined;
        }
      }
      const packed = core.pack(input, assetData, bundleToPack);
      const slug = defaultFilenameFor(doc);
      const target = asNew ? slug : (filePath ?? slug);
      const saved = asNew
        ? await host.bytes.saveFile({ bytes: packed, suggestedName: slug })
        : await host.bytes.saveFile({ path: target, bytes: packed });
      if (saved?.cancelled || saved === null) return { cancelled: true };
      const wasUntitled = !filePath || asNew;
      // Compute the comparison before the path update so the default untitled title fallback
      // does not look like an edit performed during the save.
      const currentJson = serializeDocJson(currentDoc());
      const stillDirty = currentJson !== payload.docJson;
      if (saved?.path) filePath = saved.path;
      else if (!filePath || asNew) filePath = target;
      if (saved?.version !== undefined) fileVersion = saved.version;
      if (bundleToPack instanceof Uint8Array) bundle = bundleToPack;
      savedJson = payload.docJson;
      checkpointJson = payload.docJson;
      setDirty(stillDirty);
      if (!stillDirty) {
        await clearDraftStorage();
      } else {
        await writeDraftNow();
      }
      const savedHistory = saved?.history ?? saved?.historyStatus;
      if (savedHistory) historyStatus = normalizeHistoryStatus(savedHistory);
      else if (historyAvailable) await refreshHistory();
      if (wasUntitled) notice(tr("Nota guardada en {path}", { path: saved?.path ?? filePath }));
      return { ...saved, path: saved?.path ?? filePath, cancelled: false };
    } finally {
      saving = false;
    }
  }

  export function saveNow(options = {}) {
    if (inFlightSave) return inFlightSave;
    let run;
    run = performSave(options)
      .catch((err) => {
        notice(tr("No se pudo guardar: {error}", { error: err?.message ?? String(err) }));
        throw err;
      })
      .finally(() => {
        if (inFlightSave === run) inFlightSave = null;
      });
    inFlightSave = run;
    return run;
  }

  async function saveNote(options = {}) {
    try {
      return await saveNow(options);
    } catch {
      return null;
    }
  }

  export function save() {
    return saveNote();
  }

  export function saveAs() {
    return saveNote({ asNew: true });
  }

  export function insertFiles(files) {
    return editorRef?.insertFiles(files);
  }

  export function isDirty() {
    return dirty || annotationDirty;
  }

  /** Explicitly discards unsaved changes: clears dirty, suppresses the destroy flush and clears the draft. */
  export async function discard() {
    discarded = true;
    draftPending = false;
    clearDraftTimer();
    setDirty(false);
    setAnnotationDirty(false);
    await clearDraftStorage();
  }

  async function runAction(action) {
    const context = {
      host,
      getDoc: currentDoc,
      getMarkdown: () => buildPayload(currentDoc(), { meta, sourceVersion, limits }).markdown,
      save,
      notice,
    };
    try {
      if (typeof action.run === "function") await action.run(context);
      else if (typeof action.onClick === "function") await action.onClick(context);
    } catch (err) {
      notice(String(err));
    }
  }

  function actionLabel(action) {
    if (typeof action.label === "function") return action.label(tr);
    return action.label ?? action.id ?? "";
  }

  async function load() {
    loading = true;
    error = "";
    try {
      if (typeof core.init === "function") {
        const initialized = await core.init();
        if (initialized) limits = initialized;
      }
      if (!limits) {
        limits = await initCore();
      }
      const file = await host.bytes.openFile();
      if (!file?.bytes) {
        assetStore = createAssetStore({ core, host });
        meta = {};
        fileVersion = null;
        sourceVersion = limits.formatVersion;
        title = "";
        readOnly = false;
        bundle = null;
        codecNotices = {};
        documentDoc = { title: "", blocks: [{ id: makeBlockId(), type: "paragraph", children: [] }] };
        loading = false;
        await tick();
        savedJson = serializeDocJson(currentDoc());
        checkpointJson = savedJson;
        await restoreDraft();
        editorRef?.focusFirstBlock();
        return;
      }
      const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
      filePath = file.path ?? null;
      fileVersion = file.version ?? null;
      if (typeof core.checkArchiveSize === "function") core.checkArchiveSize(bytes.byteLength, limits);
      const inspection = core.inspect(bytes);
      if (inspection?.warnings?.length && !(await confirmInspect(inspection))) {
        const cancelled = host?.bytes?.openCancelled ?? host?.system?.openCancelled ?? host?.openCancelled;
        if (typeof cancelled === "function") {
          try { await cancelled(); } catch {}
        }
        error = tr("Se canceló la apertura de la nota.");
        notice(error);
        loading = false;
        return;
      }
      const opened = core.open(bytes);
      bundle = opened.history ? core.bundleBytes(bytes, opened.history.index) : null;
      readOnly = Boolean(opened.readOnlyReason)
        || opened.sourceVersion > limits.maxDocVersion
        || isReadOnlyVersion(opened.docJson, opened.meta);
      sourceVersion = opened.sourceVersion;
      meta = parseMetaJson(opened.meta);
      assetStore = createAssetStore({ core, host, sourceBytes: bytes, openedAssets: opened.assets });
      const lookup = assetStore.lookup();
      const doc = opened.docJson
        ? hydrateDocJson(opened.docJson, lookup)
        : { title: opened.title, blocks: parseMarkdownToBlocks(opened.markdown || "", lookup) };
      title = opened.title || (doc.title !== "Untitled Note" ? doc.title : "") || fileStem;
      documentDoc = { title: doc.title, blocks: doc.blocks };
      loading = false;
      await refreshCodecNotices((opened.assets ?? []).map((asset) => asset.name));
      await tick();
      savedJson = serializeDocJson(currentDoc());
      checkpointJson = savedJson;
      if (!readOnly) {
        await restoreDraft();
        await refreshHistory();
      }
    } catch (err) {
      error = tr("No se pudo abrir la nota: {error}", { error: String(err) });
      loading = false;
      notice(error);
    }
  }

  function onVisibilityChange() {
    flushPendingDraft();
  }

  function onBeforeUnload() {
    flushPendingDraft();
  }

  function onWindowKeyDown(event) {
    if (player && event.key === "Escape") {
      event.preventDefault();
      closePlayer();
      return;
    }
    if (event.defaultPrevented) return;
    const action = shortcuts.actionFor(event);
    if (action === "attachments") {
      event.preventDefault();
      toggleAttachments();
    } else if (action === "history" && historyAvailable) {
      event.preventDefault();
      toggleHistory();
    } else if (action === "preferences" && host?.preferences) {
      event.preventDefault();
      showPreferences = true;
    }
  }

  onMount(() => {
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);
    load().catch(() => {});
  });

  onDestroy(() => {
    disposed = true;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("beforeunload", onBeforeUnload);
    if (!discarded) flushPendingDraft();
    clearTimeout(changeTimer);
    clearDraftTimer();
    if (pendingResolver) {
      const resolve = pendingResolver;
      pendingResolver = null;
      resolve(false);
    }
    assetStore?.dispose();
    assetStore = null;
  });

  // Keep the disposed flag observable for callers that unmount while an async save is pending.
  export function isDisposed() {
    return disposed;
  }
</script>

<svelte:window onkeydown={onWindowKeyDown} />

<div class="note-editor" style="--cn-note-zoom:1" bind:this={noteRoot}>
  <div class="actions-bar">
    <IconButton icon="undo" label={tr("Deshacer")} title={shortcuts.title(tr("Deshacer"), "undo")} disabled={readOnly || !editorState.canUndo} onclick={() => editorRef?.undo()} />
    <IconButton icon="redo" label={tr("Rehacer")} title={shortcuts.title(tr("Rehacer"), "redo")} disabled={readOnly || !editorState.canRedo} onclick={() => editorRef?.redo()} />
    <IconButton icon="paperclip" label={tr("Adjuntos")} title={shortcuts.title(tr("Imágenes y textos pegados de la nota, con su número"), "attachments")} on={showAttachments} onclick={toggleAttachments} />
    {#if historyAvailable}
      <IconButton icon="history" label={`${tr("Historial")} (${historyStatus?.total ?? 0})`} title={shortcuts.title(tr("Checkpoints guardados en la nota"), "history")} on={showHistory} onclick={toggleHistory}>{historyStatus?.total ?? 0}</IconButton>
    {/if}
    <span class="spacer"></span>
    {#each hostActions as action (action.id)}
      <button onclick={() => runAction(action)} title={action.title ?? actionLabel(action)}>{actionLabel(action)}</button>
    {/each}
    {#if saving}<span class="saving" role="status">{tr("guardando…")}</span>{/if}
    <IconButton icon="save" label={tr("Guardar")} title={shortcuts.title(tr("Guardar"), "save")} disabled={saving || loading || readOnly || Boolean(error)} onclick={() => saveNote()} />
    {#if host?.preferences}
      <IconButton icon="settings" label={tr("Preferencias")} title={shortcuts.title(tr("Preferencias"), "preferences")} onclick={() => { showPreferences = true; }} />
    {/if}
  </div>

  <Toolbar
    {title}
    {readOnly}
    {shortcuts}
    active={editorState.active}
    {bigImages}
    t={tr}
    onTitleInput={(value) => { title = value; onEdit(tr("Título")); }}
    onSetBlockType={(type, level, toggle) => editorRef?.setBlockType(type, level, toggle)}
    onToggleMark={(mark) => editorRef?.toggleMark(mark)}
    onClearFormatting={() => editorRef?.clearFormatting()}
    onOpenLinkBar={() => editorRef?.openLinkBar()}
    onPickImages={() => editorRef?.pickImages()}
    onDrawDiagram={drawDiagram}
    onToggleBig={() => { bigImages = !bigImages; }}
    onInsertTable={() => editorRef?.insertTable()}
    onInsertDivider={() => editorRef?.insertDivider()}
  />

  <Subbar
    t={tr}
    {readOnly}
    linkBar={editorState.linkBar}
    chipBar={editorState.chipBar}
    tableActive={editorState.tableActive}
    tableWrap={editorState.tableWrap}
    onLinkUrl={(url) => editorRef?.setLinkUrl(url)}
    onApplyLink={() => editorRef?.applyLink()}
    onRemoveLink={() => editorRef?.removeLink()}
    onCancelLink={() => editorRef?.cancelLinkBar()}
    onChipCaption={(caption) => editorRef?.setChipCaption(caption)}
    onCommitCaption={() => editorRef?.commitCaption()}
    onOpenChip={() => {
      const chip = editorState.chipBar?.name;
      if (!chip) return;
      const el = document.querySelector(".doc .nchip.selected");
      if (el) editorRef?.openChip(el);
    }}
    onCopyImage={canCopyImage() ? () => copyImage(editorRef?.selectedChip()) : null}
    onAnnotate={() => annotate(editorRef?.selectedChip())}
    onEditDiagram={editorState.chipBar?.isDiagram ? () => editDiagram(editorRef?.selectedChip()) : null}
    onConvertDiagram={editorState.chipBar?.isMermaid ? () => convertDiagram(editorRef?.selectedChip()) : null}
    onChipHistory={assetHistoryAvailable ? () => showAssetHistory(editorRef?.selectedChip()) : null}
    onRemoveChip={() => editorRef?.removeChip()}
    onTableOp={(op) => editorRef?.tableOp(op)}
    onToggleTableWrap={() => editorRef?.toggleTableWrap()}
  />

  {#if showHistory && historyAvailable}
    <HistoryPanel history={historyStatus} error={historyError} t={tr} lang={hostLang} onJump={jump} asset={historyAsset} onRestoreAsset={restoreAsset} onShowAll={() => { historyAsset = null; }} />
  {/if}

  {#if showAttachments}
    <div class="popover attachments">
      {#each attachmentItems as item (item.el)}
        {#if item.paste}
          <button onclick={() => revealAttachment(item)} title={tr("Ir al texto pegado y desplegarlo")}>
            <span class="thumb"><Icon name="pilcrow" /></span>
            <span class="num">#{item.n}</span>
            <span class="msg">{item.name}</span>
            <span class="when">{tr(item.lines === 1 ? "{n} línea" : "{n} líneas", { n: item.lines })}</span>
          </button>
        {:else}
          <button onclick={() => revealAttachment(item)} ondblclick={() => editorRef?.openChip(item.el)} title={tr("Clic: ir al adjunto · doble clic: abrir o reproducir")}>
            {#if item.media === "audio"}
              <span class="thumb"><Icon name="music" /></span>
            {:else if attachmentUrls[item.staged]}
              {#if item.media === "video"}
                <video src={attachmentUrls[item.staged]} muted preload="metadata"></video>
              {:else}
                <img src={attachmentUrls[item.staged]} alt="" />
              {/if}
            {:else}
              <span class="thumb"><Icon name={item.media === "video" ? "play" : "image"} /></span>
            {/if}
            <span class="num">#{item.n}</span>
            <span class="msg">{item.caption || item.name}{#if codecNotices[item.name]}<small class="codec">{tr(codecNotices[item.name])}</small>{/if}</span>
            <span class="when">{formatBytes(item.size)}</span>
          </button>
        {/if}
      {:else}
        <p class="empty">{tr("La nota no tiene imágenes.")}</p>
      {/each}
    </div>
  {/if}

  {#if error}
    <p class="error">{error}</p>
  {/if}
  {#if readOnly}
    <p class="notice">{tr("Esta nota se guardó con una versión más nueva; se abre en solo lectura.")}</p>
  {/if}
  {#each codecNoticeList as codecNotice (codecNotice)}
    <p class="notice codec-notice">{tr(codecNotice)}</p>
  {/each}

  {#if showPreferences && host?.preferences}
    <PreferencesDialog preferences={host.preferences} listFonts={host.system?.listFonts} onClose={() => { showPreferences = false; }} />
  {/if}

  {#if documentDoc}
    <Editor
      bind:this={editorRef}
      doc={documentDoc}
      {readOnly}
      token={editorToken}
      t={tr}
      {limits}
      thresholdWarnings={core.thresholdWarnings}
      {confirmWarnings}
      {mediaDataFor}
      {stageFile}
      {pickFiles}
      {readClipboardImage}
      {readText}
      {diagramFrom}
      {importExcalidraw}
      onDiagramOpen={editDiagram}
      onChange={onEdit}
      onNotice={notice}
      onStateChange={(state) => { editorState = state; }}
      {onChipActivate}
      onPreview={(next) => { preview = next; }}
      onSave={() => saveNote()}
      {openUrl}
      {exportSelection}
      onDestroying={flushDraftOnDestroying}
      {bigImages}
      {shortcuts}
    />
  {:else if loading}
    <p class="loading">{tr("Cargando…")}</p>
  {/if}

  {#if player}
    <ChipView mode="player" item={player} url={player.url} {readOnly} t={tr} notice={playerNotice} onClose={closePlayer} onCopyImage={canCopyImage() ? () => copyImage(player) : null} onAnnotate={player.extra?.diagram ? null : () => annotate(player)} />
  {/if}
  {#if preview}
    <ChipView
      mode="preview"
      item={preview}
      url={preview.url}
      {readOnly}
      t={tr}
      onCopyImage={canCopyImage() ? () => copyImage(preview) : null}
      onOpen={() => editorRef?.openChip(preview.el)}
      onAnnotate={preview.extra?.diagram ? null : () => annotate(preview)}
      onEditDiagram={isEditableDiagram(preview) ? () => editDiagram(preview) : null}
      onConvertDiagram={mermaidCode(preview.extra) !== null ? () => convertDiagram(preview) : null}
      onHoverStart={() => editorRef?.holdPreview()}
      onHoverEnd={() => editorRef?.releasePreview()}
    />
  {/if}

  {#if annotating}
    <annotateTools.Annotator
      image={annotating.image}
      width={annotating.width}
      height={annotating.height}
      layers={annotating.layers}
      t={tr}
      {shortcuts}
      busy={annotationBusy}
      onDirty={setAnnotationDirty}
      onApply={applyAnnotation}
      onCancel={cancelAnnotation}
    />
  {/if}

  {#if diagram}
    <mermaidTools.DiagramEditor code={diagram.code} t={tr} {shortcuts} busy={annotationBusy} onDirty={setAnnotationDirty} onApply={applyDiagram} onCancel={cancelDiagram} />
  {/if}

  {#if sceneSession}
    <excalidrawTools.SceneEditor t={tr} lang={hostLang} scene={sceneSession.scene ?? null} isApplied={sceneSession.isApplied ?? true} {shortcuts} preferences={host?.preferences} {loadMermaid} confirmDiscard={confirmDiscardDiagram} busy={sceneBusy} onDirty={setAnnotationDirty} onApply={applyScene} onCancel={cancelScene} onOpenLink={openSceneLink} />
  {/if}

  <WarningsDialog
    request={pendingConfirm}
    t={tr}
    onConfirm={() => resolveDialog(true)}
    onCancel={() => resolveDialog(false)}
  />
</div>

<style>
  .note-editor {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    background: var(--cn-bg-card);
    color: var(--cn-fg);
    font: var(--cn-font-size-ui) var(--cn-font-ui);
    container: pane / inline-size;
  }
  .actions-bar {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 30px;
    padding: 3px 8px;
    border-bottom: 1px solid var(--cn-line);
    flex-shrink: 0;
    overflow: hidden;
  }
  .actions-bar button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    background: none;
    border: 1px solid transparent;
    color: var(--cn-fg-muted);
    cursor: pointer;
    border-radius: var(--cn-radius-ctl);
    padding: 1px 6px;
    font: inherit;
    font-size: 11px;
    height: 24px;
  }
  .actions-bar button:hover:not(:disabled) { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .actions-bar button.on { background: var(--cn-bg-selected); color: var(--cn-fg); }
  .actions-bar button:disabled { opacity: 0.4; cursor: default; }
  .saving { font-size: 11px; color: var(--cn-fg-muted); }
  .spacer { flex: 1 1 0; min-width: 0; }
  .error { color: var(--cn-danger); padding: 16px 24px; margin: 0; }
  .loading { color: var(--cn-fg-muted); padding: 16px 24px; margin: 0; font-size: 12px; }
  .notice {
    margin: 0;
    padding: 8px 24px;
    border-bottom: 1px solid var(--cn-line);
    color: var(--cn-fg-muted);
    font-size: 12px;
  }
  .popover {
    position: absolute;
    right: 10px;
    top: 44px;
    z-index: 5;
    display: flex;
    flex-direction: column;
    min-width: 240px;
    max-height: 60%;
    overflow: auto;
    padding: 4px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
  }
  .popover button {
    display: flex;
    gap: 10px;
    align-items: center;
    text-align: left;
    width: 100%;
    white-space: nowrap;
    flex-shrink: 0;
    background: none;
    border: 1px solid transparent;
    color: var(--cn-fg-muted);
    border-radius: var(--cn-radius-ctl);
    padding: 2px 7px;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    min-height: 40px;
    transition: background var(--cn-ease), color var(--cn-ease);
  }
  .popover button:hover { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .popover .when { color: var(--cn-fg-faint); font-variant-numeric: tabular-nums; }
  .popover .msg { flex: 1; color: var(--cn-fg); overflow: hidden; text-overflow: ellipsis; display: flex; flex-direction: column; }
  .popover .msg .codec { color: var(--cn-fg-faint); font-size: 11px; white-space: normal; }
  .popover .empty { margin: 8px; color: var(--cn-fg-muted); font-size: 12px; }
  .popover .thumb {
    width: 44px;
    height: 32px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-chip);
    color: var(--cn-fg-muted);
  }
  .popover img { width: 44px; height: 32px; object-fit: cover; border-radius: var(--cn-radius-chip); border: 1px solid var(--cn-line); flex-shrink: 0; }
  .popover video { width: 44px; height: 32px; object-fit: cover; border-radius: var(--cn-radius-chip); border: 1px solid var(--cn-line); flex-shrink: 0; background: var(--cn-media-bg); }
  .num { color: var(--cn-accent); font-variant-numeric: tabular-nums; min-width: 2.2em; }
</style>
