<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { IconButton, NoteEditor, PreferencesDialog, createShortcuts, defaultCore, initCore, t } from "carpinote-editor";
  import type { Core, NoteEditorInstance, NoteHostPreferences, TranslateParams } from "carpinote-editor";
  import { createFontLister } from "@/lib/fonts.ts";
  import type { WebEnv } from "@/lib/env.ts";
  import type { OpenedFile } from "@/lib/fsAccess.ts";
  import { chooseNoteFile, createWebHost } from "@/lib/webHost.ts";
  import type { CurrentFile, WebHost } from "@/lib/webHost.ts";

  interface Props {
    env?: WebEnv;
    preferences?: NoteHostPreferences | null;
  }

  let { env = globalThis, preferences = null }: Props = $props();

  // svelte-ignore state_referenced_locally
  const shortcuts = createShortcuts(preferences);

  let host = $state<WebHost | null>(null);
  let editorCore = $state<Core | undefined>(undefined);
  let editor = $state<NoteEditorInstance | null>(null);
  let dirty = $state(false);
  let currentFile = $state<CurrentFile>({ path: null, hasHandle: false });
  let notice = $state("");
  let error = $state("");
  let busy = $state(false);
  let showPreferences = $state(false);

  const tr = (text: string, params: TranslateParams = null): string => t(text, params);

  function inlineWasmBytes(): Uint8Array | null {
    const el = env.document?.getElementById("carpinote-wasm") as HTMLTemplateElement | null;
    const raw = (el?.content?.textContent ?? el?.textContent ?? "").trim();
    if (!raw) return null;
    const binary = atob(raw.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function coreForBuild(): Core {
    if (!env.document?.getElementById("carpinote-wasm")) return defaultCore;
    let bytes: Uint8Array | null = null;
    return {
      ...defaultCore,
      init: () => {
        bytes ??= inlineWasmBytes();
        return initCore(bytes as Parameters<typeof initCore>[0]);
      },
    };
  }

  function closeHost(): void {
    host?.dispose?.();
    host = null;
    editorCore = undefined;
    editor = null;
    dirty = false;
    currentFile = { path: null, hasHandle: false };
    notice = "";
  }

  function discardCurrent(): boolean {
    if (!host || !dirty) return true;
    return env.confirm?.(tr("¿Cerrar la nota actual sin guardar los cambios?")) ?? true;
  }

  function startWith(fileInfo: OpenedFile | null): void {
    closeHost();
    editorCore = coreForBuild();
    error = "";
    currentFile = {
      path: fileInfo?.path ?? null,
      hasHandle: Boolean(fileInfo?.handle),
    };
    host = createWebHost({
      env,
      initialFile: fileInfo,
      preferences,
      onNotice: (message) => { notice = message; },
      onFileChange: (file) => {
        currentFile = {
          path: file?.path ?? null,
          hasHandle: Boolean(file?.hasHandle),
        };
      },
    });
  }

  async function openNote(): Promise<void> {
    if (busy) return;
    if (!discardCurrent()) return;
    busy = true;
    error = "";
    try {
      const picked = await chooseNoteFile({ env });
      if (picked) startWith(picked);
    } catch (err) {
      error = String((err as { message?: unknown } | null | undefined)?.message ?? err);
    } finally {
      busy = false;
    }
  }

  function newNote(): void {
    if (!discardCurrent()) return;
    startWith(null);
  }

  function saveHint(hasHandle: boolean): string {
    const keys = shortcuts.label("save");
    if (!keys) {
      return hasHandle ? tr("Guardar escribe en este archivo.") : tr("Guardar descarga una copia.");
    }
    return hasHandle ? tr("{keys} guarda en este archivo.", { keys }) : tr("{keys} descarga una copia.", { keys });
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const action = shortcuts.actionFor(event);
    if (action === "save") {
      if (!host) return;
      event.preventDefault();
      editor?.save?.();
      return;
    }
    if (action === "saveAs") {
      if (!host) return;
      event.preventDefault();
      editor?.saveAs?.();
      return;
    }
    if (action === "open") {
      event.preventDefault();
      void openNote();
      return;
    }
    if (action === "new") {
      event.preventDefault();
      newNote();
      return;
    }
    // With an open note the editor owns this one.
    if (action === "preferences" && preferences && !host) {
      event.preventDefault();
      showPreferences = true;
    }
  }

  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  }

  onMount(() => {
    if (typeof env?.addEventListener !== "function") return undefined;
    env.addEventListener("keydown", onKeydown);
    env.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      env.removeEventListener?.("keydown", onKeydown);
      env.removeEventListener?.("beforeunload", onBeforeUnload);
    };
  });

  onDestroy(() => closeHost());
</script>

<div class="app">
  <header class="topbar">
    <span class="brand">carpinote</span>
    <span class="spacer"></span>
    {#if host}
      <span
        class="file-pill"
        title={saveHint(Boolean(currentFile?.hasHandle))}
      >
        {currentFile?.path || tr("Sin archivo")}
      </span>
      <button onclick={() => editor?.saveAs?.()} disabled={busy}>
        {!currentFile?.hasHandle && host.ioMode === "fsa" ? tr("Elegir archivo destino") : tr("Guardar como…")}
      </button>
      <IconButton icon="folder" label={tr("Abrir nota")} onclick={openNote} disabled={busy} />
      <IconButton icon="fileAdd" label={tr("Nueva nota")} onclick={newNote} disabled={busy} />
    {:else if preferences}
      <IconButton icon="settings" label={tr("Preferencias")} onclick={() => { showPreferences = true; }} />
    {/if}
  </header>

  {#if notice}
    <div class="notice">
      <span role="status">{notice}</span>
      <IconButton icon="close" label={tr("Cerrar aviso")} small onclick={() => { notice = ""; }} />
    </div>
  {/if}

  <main class="stage">
    {#if host}
      {#key host}
        <NoteEditor
          {host}
          core={editorCore}
          bind:this={editor}
          onDirtyChange={(value) => { dirty = Boolean(value); }}
        />
      {/key}
    {:else}
      <section class="landing">
        <h1>{tr("Tus notas, sin servidor")}</h1>
        <p>{tr("Abre una nota .carpi o crea una nueva. Todo se procesa en tu navegador.")}</p>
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

  {#if showPreferences && preferences}
    <PreferencesDialog {preferences} listFonts={createFontLister(env)} hasIconChoice onClose={() => { showPreferences = false; }} />
  {/if}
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
  .file-pill {
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 3px 8px;
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    color: var(--cn-fg-muted);
    font-size: 12px;
  }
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
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 3px 12px;
    border-bottom: 1px solid var(--cn-line);
    color: var(--cn-fg-muted);
    font-size: 12px;
  }
  .notice span { flex: 1; min-width: 0; }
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
