<script>
  import { onDestroy } from "svelte";
  import { NoteEditor, defaultCore, initCore, t } from "capynote-editor";
  import { chooseNoteFile, createWebHost } from "@/lib/webHost.js";

  let { env = globalThis } = $props();

  let host = $state(null);
  let editorCore = $state(null);
  let notice = $state("");
  let error = $state("");
  let busy = $state(false);

  const tr = (text, params = null) => t(text, params);

  function inlineWasmBytes() {
    const el = env.document?.getElementById("capynote-wasm");
    const raw = (el?.content?.textContent ?? el?.textContent ?? "").trim();
    if (!raw) return null;
    const binary = atob(raw.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function coreForBuild() {
    if (!env.document?.getElementById("capynote-wasm")) return defaultCore;
    let bytes = null;
    return {
      ...defaultCore,
      init: () => {
        bytes ??= inlineWasmBytes();
        return initCore(bytes);
      },
    };
  }

  function closeHost() {
    host?.dispose?.();
    host = null;
    editorCore = null;
    notice = "";
  }

  function discardCurrent() {
    if (!host) return true;
    return env.confirm?.(tr("¿Cerrar la nota actual sin guardar los cambios?")) ?? true;
  }

  function startWith(fileInfo) {
    closeHost();
    editorCore = coreForBuild();
    error = "";
    host = createWebHost({
      env,
      initialFile: fileInfo,
      onNotice: (message) => { notice = message; },
    });
  }

  async function openNote() {
    if (busy) return;
    if (!discardCurrent()) return;
    busy = true;
    error = "";
    try {
      const picked = await chooseNoteFile({ env });
      if (picked) startWith(picked);
    } catch (err) {
      error = String(err?.message ?? err);
    } finally {
      busy = false;
    }
  }

  function newNote() {
    if (!discardCurrent()) return;
    startWith(null);
  }

  onDestroy(() => closeHost());
</script>

<div class="app">
  <header class="topbar">
    <span class="brand">capynote</span>
    <span class="spacer"></span>
    {#if host}
      <button onclick={openNote} disabled={busy}>{tr("Abrir")}</button>
      <button onclick={newNote} disabled={busy}>{tr("Nueva nota")}</button>
    {/if}
  </header>

  {#if notice}
    <p class="notice" role="status">{notice}</p>
  {/if}

  <main class="stage">
    {#if host}
      {#key host}
        <NoteEditor {host} core={editorCore} />
      {/key}
    {:else}
      <section class="landing">
        <h1>{tr("Tus notas, sin servidor")}</h1>
        <p>{tr("Abre una nota .capynote o crea una nueva. Todo se procesa en tu navegador.")}</p>
        {#if error}
          <p class="error" role="alert">{error}</p>
        {/if}
        <div class="buttons">
          <button class="primary" onclick={openNote} disabled={busy}>{tr("Abrir nota")}</button>
          <button onclick={newNote} disabled={busy}>{tr("Nueva nota")}</button>
        </div>
        <p class="hint">
          {tr("Si el navegador permite File System Access, se guarda sobre el mismo archivo; si no, se descarga una copia.")}
        </p>
      </section>
    {/if}
  </main>
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    min-height: 0;
    background: var(--cn-bg-app);
    color: var(--cn-fg);
    font: var(--cn-font-size-ui) var(--cn-font-ui);
  }
  .topbar {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    padding: 0 12px;
    border-bottom: 1px solid var(--cn-line);
    flex-shrink: 0;
  }
  .brand {
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .spacer { flex: 1 1 0; }
  .topbar button,
  .buttons button {
    padding: 5px 12px;
    font: inherit;
    font-size: 12px;
    border-radius: var(--cn-radius-ctl);
    border: 1px solid var(--cn-line);
    background: none;
    color: var(--cn-fg-muted);
    cursor: pointer;
  }
  .topbar button:hover:not(:disabled),
  .buttons button:hover:not(:disabled) {
    background: var(--cn-bg-hover);
    color: var(--cn-fg);
  }
  .topbar button:disabled,
  .buttons button:disabled { opacity: 0.5; cursor: default; }
  .buttons .primary {
    background: var(--cn-accent);
    border-color: var(--cn-accent);
    color: var(--cn-accent-fg);
    font-weight: 600;
  }
  .notice {
    margin: 0;
    padding: 6px 12px;
    border-bottom: 1px solid var(--cn-line);
    color: var(--cn-fg-muted);
    font-size: 12px;
  }
  .stage {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .landing {
    max-width: 560px;
    margin: auto;
    padding: 32px 24px;
    text-align: center;
  }
  .landing h1 { font-size: 22px; margin: 0 0 10px; }
  .landing p { color: var(--cn-fg-muted); line-height: 1.5; }
  .landing .hint { font-size: 12px; color: var(--cn-fg-faint); margin-top: 20px; }
  .landing .error { color: var(--cn-danger); }
  .buttons {
    display: flex;
    justify-content: center;
    gap: 8px;
    margin-top: 18px;
  }
</style>
