<script>
  import { onDestroy, onMount, tick } from "svelte";
  import ChipView from "@/ChipView.svelte";
  import Editor from "@/Editor.svelte";
  import HistoryPanel from "@/HistoryPanel.svelte";
  import Icon from "@/Icon.svelte";
  import Subbar from "@/Subbar.svelte";
  import Toolbar from "@/Toolbar.svelte";
  import WarningsDialog from "@/WarningsDialog.svelte";
  import { createAssetStore } from "@/assetStore.js";
  import { defaultCore, initCore } from "@/core.js";
  import {
    hydrateDocJson,
    isReadOnlyVersion,
    makeBlockId,
    mediaOf,
    parseMarkdownToBlocks,
    parseMetaJson,
    readImageDimensionsFromBytes,
    serializeDocJson,
    slugifyTitle,
  } from "@/doc.js";
  import { emptyHistoryStatus, normalizeHistoryStatus } from "@/history.js";
  import { mediaExtensions } from "@/doc.js";
  import { extensionOf, formatBytes } from "@/media.js";
  import {
    buildPayload,
    checkpointRequestOf,
    packInputOf,
  } from "@/payload.js";
  import { inspectRequest, thresholdRequest } from "@/warnings.js";
  import { t as packageT } from "@/i18n.js";

  let { host, core = defaultCore, clock = () => Date.now() } = $props();

  const tr = (text, params = null) => {
    const translate = host?.system?.t ?? host?.t;
    return typeof translate === "function" ? translate(text, params) : packageT(text, params);
  };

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
  let historyStatus = $state(null);
  let historyError = $state("");
  let pendingConfirm = $state(null);
  let preview = $state(null);
  let player = $state(null);
  let attachmentItems = $state([]);
  let attachmentUrls = $state({});
  let codecNotices = $state({});
  let bigImages = $state(false);

  let editorRef = $state(null);
  let pendingResolver = null;
  let assetStore = null;
  let meta = {};
  let sourceVersion = 3;
  let savedJson = "";
  let checkpointJson = "";
  let bundle = null;
  let lastAction = "Editar";
  let changeTimer = null;
  let disposed = false;

  const fileStem = $derived(((filePath ?? "").split("/").pop() ?? "").replace(/\.capynote$/i, ""));
  const historyAvailable = $derived(host?.features?.history === true && Boolean(host?.history) && !readOnly);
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
    return editorRef?.getDoc(title, fileStem || "Untitled Note") ?? {
      title: title.trim() || fileStem || "Untitled Note",
      blocks: [],
    };
  }

  function setDirty(value) {
    dirty = value;
  }

  function onEdit(label) {
    if (readOnly) return;
    lastAction = label;
    setDirty(true);
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => { flush().catch(() => {}); }, 700);
  }

  async function payloadFor(doc) {
    const payload = buildPayload(doc, { meta, sourceVersion, limits });
    const bytes = [];
    for (const asset of payload.assets) bytes.push(await assetStore.bytesOf(asset.stagedName));
    return { payload, bytes };
  }

  async function flush() {
    clearTimeout(changeTimer);
    if (!editorRef || !assetStore || !limits || readOnly) return;
    const doc = currentDoc();
    const json = serializeDocJson(doc);
    setDirty(json !== savedJson);
    if (!historyAvailable || historyError || json === checkpointJson) return;
    checkpointJson = json;
    const request = checkpointRequestOf(doc, { meta, sourceVersion, limits, message: lastAction, clockMs: clock() });
    const assets = [];
    for (const asset of request.assets) {
      assets.push({
        name: asset.exportName,
        stagedName: assetStore.stagedNameFor(asset.stagedName),
        bytes: await assetStore.bytesOf(asset.stagedName),
      });
    }
    try {
      const next = await host.history.checkpoint({
        markdown: request.markdown,
        docJson: request.docJson,
        title: request.title,
        message: request.message,
        clockMs: request.clockMs,
        assets,
      });
      historyError = "";
      historyStatus = normalizeHistoryStatus(next);
    } catch (err) {
      historyError = String(err);
      notice(tr("historial: {error}", { error: historyError }));
    }
  }

  async function refreshHistory() {
    if (!historyAvailable || !host?.history) return;
    try {
      historyStatus = normalizeHistoryStatus(await host.history.status());
      historyError = "";
    } catch (err) {
      historyError = String(err);
      historyStatus = emptyHistoryStatus();
      notice(tr("historial: {error}", { error: historyError }));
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
        { name: tr("Imágenes, video y audio"), extensions: ext.all },
        { name: tr("Imágenes"), extensions: ext.image },
        { name: tr("Video"), extensions: ext.video },
        { name: tr("Audio"), extensions: ext.audio },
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
    return host?.system?.clipboard?.readText?.() ?? Promise.resolve("");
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
    showHistory = !showHistory;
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
          assetStore.addMemory(asset.name, bytes);
        }
        await refreshCodecNotices(contents.assets.map((asset) => asset.name));
      }
      const lookup = assetStore.lookup();
      const doc = contents?.docJson
        ? hydrateDocJson(contents.docJson, lookup)
        : { title: contents?.title ?? "", blocks: parseMarkdownToBlocks(contents?.markdown ?? "", lookup) };
      if (contents?.meta) meta = parseMetaJson(contents.meta);
      if (contents?.sourceVersion) sourceVersion = Number(contents.sourceVersion);
      title = contents?.title || (doc.title !== "Untitled Note" ? doc.title : "") || fileStem;
      documentDoc = { title: doc.title, blocks: doc.blocks };
      await tick();
      checkpointJson = serializeDocJson(currentDoc());
      await refreshHistory();
      setDirty(true);
    } catch (err) {
      notice(tr("historial: {error}", { error: String(err) }));
    }
  }

  async function saveNote({ asNew = false } = {}) {
    if (saving || loading || error || readOnly || !editorRef || !limits) return;
    saving = true;
    try {
      clearTimeout(changeTimer);
      const doc = currentDoc();
      const { payload, bytes: assetData } = await payloadFor(doc);
      const input = packInputOf(payload, clock());
      let bundleToPack = bundle ?? undefined;
      if (historyAvailable && typeof host?.history?.export === "function") {
        try {
          const exported = await host.history.export();
          if (exported) bundleToPack = exported instanceof Uint8Array ? exported : new Uint8Array(exported);
        } catch {}
      }
      const packed = core.pack(input, assetData, bundleToPack);
      const slug = `${slugifyTitle(doc.title)}.capynote`;
      const target = asNew ? slug : (filePath ?? slug);
      const saved = asNew
        ? await host.bytes.saveFile({ bytes: packed, suggestedName: slug })
        : await host.bytes.saveFile({ path: target, bytes: packed });
      const wasUntitled = !filePath || asNew;
      if (saved?.path) filePath = saved.path;
      else if (!filePath || asNew) filePath = target;
      if (bundleToPack instanceof Uint8Array) bundle = bundleToPack;
      savedJson = payload.docJson;
      checkpointJson = payload.docJson;
      setDirty(false);
      if (wasUntitled) notice(tr("Nota guardada en {path}", { path: filePath }));
    } catch (err) {
      notice(tr("No se pudo guardar: {error}", { error: String(err) }));
    } finally {
      saving = false;
    }
  }

  export function save() {
    return saveNote();
  }

  export function saveAs() {
    return saveNote({ asNew: true });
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
        editorRef?.focusFirstBlock();
        return;
      }
      const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
      filePath = file.path ?? null;
      if (typeof core.checkArchiveSize === "function") core.checkArchiveSize(bytes.byteLength, limits);
      const inspection = core.inspect(bytes);
      if (inspection?.warnings?.length && !(await confirmInspect(inspection))) {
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
      if (!readOnly) await refreshHistory();
    } catch (err) {
      error = tr("No se pudo abrir la nota: {error}", { error: String(err) });
      loading = false;
      notice(error);
    }
  }

  onMount(() => {
    load().catch(() => {});
  });

  onDestroy(() => {
    disposed = true;
    clearTimeout(changeTimer);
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

<svelte:window onkeydown={(e) => { if (player && e.key === "Escape") { e.preventDefault(); closePlayer(); } }} />

<div class="note-editor" style="--cn-note-zoom:1">
  <div class="actions-bar">
    <button class="glyph" disabled={readOnly || !editorState.canUndo} onclick={() => editorRef?.undo()} title={tr("Deshacer (Ctrl+Z)")}>↶</button>
    <button class="glyph" disabled={readOnly || !editorState.canRedo} onclick={() => editorRef?.redo()} title={tr("Rehacer (Ctrl+Y)")}>↷</button>
    <button class:on={showAttachments} onclick={toggleAttachments} title={tr("Imágenes y textos pegados de la nota, con su número")}><Icon name="paperclip" size={13} /><span class="lbl">{tr("Adjuntos")}</span></button>
    {#if historyAvailable}
      <button class:on={showHistory} onclick={toggleHistory} title={tr("Checkpoints guardados en la nota")}><Icon name="history" size={13} /><span class="lbl">{tr("Historial")}</span> {historyStatus?.total ?? 0}</button>
    {/if}
    <span class="spacer"></span>
    {#each hostActions as action (action.id)}
      <button onclick={() => runAction(action)} title={action.title ?? actionLabel(action)}>{actionLabel(action)}</button>
    {/each}
    <button onclick={() => saveNote()} disabled={saving || loading || readOnly || Boolean(error)} title={tr("Guardar (Ctrl+S)")}><Icon name="save" size={13} /><span class="lbl">{saving ? tr("guardando…") : tr("Guardar")}</span></button>
  </div>

  <Toolbar
    {title}
    {readOnly}
    active={editorState.active}
    {bigImages}
    t={tr}
    onTitleInput={(value) => { title = value; onEdit(tr("Título")); }}
    onSetBlockType={(type, level, toggle) => editorRef?.setBlockType(type, level, toggle)}
    onToggleMark={(mark) => editorRef?.toggleMark(mark)}
    onClearFormatting={() => editorRef?.clearFormatting()}
    onOpenLinkBar={() => editorRef?.openLinkBar()}
    onPickImages={() => editorRef?.pickImages()}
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
    onRemoveChip={() => editorRef?.removeChip()}
    onTableOp={(op) => editorRef?.tableOp(op)}
    onToggleTableWrap={() => editorRef?.toggleTableWrap()}
  />

  {#if showHistory && historyAvailable}
    <HistoryPanel history={historyStatus} error={historyError} t={tr} onJump={jump} />
  {/if}

  {#if showAttachments}
    <div class="popover attachments">
      {#each attachmentItems as item (item.el)}
        {#if item.paste}
          <button onclick={() => revealAttachment(item)} title={tr("Ir al texto pegado y desplegarlo")}>
            <span class="thumb">¶</span>
            <span class="num">#{item.n}</span>
            <span class="msg">{item.name}</span>
            <span class="when">{tr("{n} líneas", { n: item.lines })}</span>
          </button>
        {:else}
          <button onclick={() => revealAttachment(item)} ondblclick={() => editorRef?.openChip(item.el)} title={tr("Clic: ir al adjunto · doble clic: abrir o reproducir")}>
            {#if item.media === "audio"}
              <span class="thumb">♪</span>
            {:else if attachmentUrls[item.staged]}
              {#if item.media === "video"}
                <video src={attachmentUrls[item.staged]} muted preload="metadata"></video>
              {:else}
                <img src={attachmentUrls[item.staged]} alt="" />
              {/if}
            {:else}
              <span class="thumb">{item.media === "video" ? "▶" : "▧"}</span>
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

  {#if documentDoc}
    <Editor
      bind:this={editorRef}
      doc={documentDoc}
      {readOnly}
      token="note"
      t={tr}
      {limits}
      thresholdWarnings={core.thresholdWarnings}
      {confirmWarnings}
      {mediaDataFor}
      {stageFile}
      {pickFiles}
      {readClipboardImage}
      {readText}
      onChange={onEdit}
      onNotice={notice}
      onStateChange={(state) => { editorState = state; }}
      {onChipActivate}
      onPreview={(next) => { preview = next; }}
      onSave={() => saveNote()}
      {bigImages}
    />
  {:else if loading}
    <p class="loading">{tr("Cargando…")}</p>
  {/if}

  {#if player}
    <ChipView mode="player" item={player} url={player.url} {readOnly} t={tr} notice={playerNotice} onClose={closePlayer} />
  {/if}
  {#if preview}
    <ChipView mode="preview" item={preview} url={preview.url} t={tr} />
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
  .actions-bar .glyph { min-width: 22px; justify-content: center; }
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
