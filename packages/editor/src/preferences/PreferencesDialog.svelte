<script lang="ts">
  import { onMount } from "svelte";
  import { keepFocusInside } from "@/ui/focus.ts";
  import { LANGUAGES, t, tn, translateError } from "@/i18n.ts";
  import AppIconPreference from "@/preferences/AppIconPreference.svelte";
  import InfoTip from "@/ui/InfoTip.svelte";
  import FontPreference from "@/preferences/FontPreference.svelte";
  import { fontSuggestions } from "@/preferences/fonts.ts";
  import ShortcutsPreference from "@/preferences/ShortcutsPreference.svelte";
  import ThemePreference from "@/preferences/ThemePreference.svelte";
  import type { Language, NoteHostPreferences, NoteHostSystem, UpdateStatus } from "@/host.ts";

  const CODE_SAMPLE = 'if (a !== 0) return ["O0", "l1I"];';

  interface Props {
    preferences: NoteHostPreferences;
    listFonts?: NoteHostSystem["listFonts"];
    hasGpuChoice?: boolean;
    hasIconChoice?: boolean;
    clearExports?: NoteHostSystem["clearExports"];
    updates?: NoteHostSystem["updates"];
    onClose?: () => void;
  }

  let { preferences, listFonts = undefined, hasGpuChoice = false, hasIconChoice = false, clearExports = undefined, updates = undefined, onClose = () => {} }: Props = $props();

  const TABS = ["general", "appearance", "writing", "shortcuts"] as const;
  type Tab = (typeof TABS)[number];

  let tab = $state<Tab>("general");

  function tabName(id: Tab) {
    if (id === "general") return t("General");
    if (id === "appearance") return t("Apariencia");
    if (id === "writing") return t("Escritura");
    return t("Atajos");
  }

  function tabFrom(key: string): Tab | undefined {
    const at = TABS.indexOf(tab);
    if (key === "ArrowRight") return TABS[(at + 1) % TABS.length];
    if (key === "ArrowLeft") return TABS.at(at - 1);
    if (key === "Home") return TABS[0];
    if (key === "End") return TABS.at(-1);
    return undefined;
  }

  const FONT_LIST_ID = "cn-pref-font-names";

  // svelte-ignore state_referenced_locally
  let language = $state<Language | null>(preferences.get("language"));
  // svelte-ignore state_referenced_locally
  let bodyFont = $state<string | null>(preferences.get("bodyFont"));
  // svelte-ignore state_referenced_locally
  let codeFont = $state<string | null>(preferences.get("codeFont"));
  // svelte-ignore state_referenced_locally
  let areAnimationsOn = $state(preferences.get("typingAnimations") !== "off");
  // svelte-ignore state_referenced_locally
  let arePastedLinksChips = $state(preferences.get("pastedLinkChips") !== "off");
  // svelte-ignore state_referenced_locally
  let isGpuOn = $state(preferences.get("gpuCompositing") === "on");
  let bodyRow = $state() as ReturnType<typeof FontPreference>;
  let codeRow = $state() as ReturnType<typeof FontPreference>;
  let shortcutsRow = $state() as ReturnType<typeof ShortcutsPreference>;
  let isClearing = $state(false);
  let exportsResult = $state("");
  let isChecking = $state(false);
  let updateResult = $state("");
  let foundUpdate = $state<UpdateStatus | null>(null);
  let saveFailed = $state(false);
  let dialog = $state<HTMLDivElement>();
  let fontNames = $state<string[]>([]);
  let areFontsRequested = false;
  let opener: HTMLElement | null = null;
  let unsubscribe = () => {};

  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    const next = (event.target as Element).getAttribute("role") === "tab" ? tabFrom(event.key) : undefined;
    if (next) {
      event.preventDefault();
      tab = next;
      dialog?.querySelector<HTMLElement>(`#cn-pref-tab-${next}`)?.focus();
      return;
    }
    if (event.key === "Tab") keepFocusInside(dialog as HTMLDivElement, event);
  }

  onMount(() => {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    unsubscribe = preferences.subscribe(() => {
      language = preferences.get("language");
      bodyFont = preferences.get("bodyFont");
      codeFont = preferences.get("codeFont");
      areAnimationsOn = preferences.get("typingAnimations") !== "off";
      arePastedLinksChips = preferences.get("pastedLinkChips") !== "off";
      isGpuOn = preferences.get("gpuCompositing") === "on";
    });
    dialog?.addEventListener("keydown", onKeyDown);
    dialog?.focus();
    return () => {
      dialog?.removeEventListener("keydown", onKeyDown);
      unsubscribe();
      if (opener?.isConnected) opener.focus();
    };
  });

  /** Once per dialog: the browser may ask for permission, and a refusal must not ask again. */
  async function requestFonts() {
    if (areFontsRequested || !listFonts) return;
    areFontsRequested = true;
    try {
      fontNames = fontSuggestions(await listFonts());
    } catch {
      // Without the list, the name can still be written by hand.
    }
  }

  async function update(key: string, setting: unknown) {
    try {
      saveFailed = !(await preferences.set(key, setting));
    } catch {
      saveFailed = true;
    }
  }

  async function emptyExports() {
    if (!clearExports || isClearing) return;
    isClearing = true;
    exportsResult = "";
    try {
      const count = await clearExports();
      exportsResult = count ? tn(count, "Se borró 1 exportación.", "Se borraron {n} exportaciones.") : t("No había exportaciones.");
    } catch (error) {
      const failure = translateError(error);
      exportsResult = failure instanceof Error ? failure.message : String(failure);
    } finally {
      isClearing = false;
    }
  }

  function describeUpdate({ state, version }: UpdateStatus) {
    if (state === "available") return t("Nueva versión {version} disponible", { version });
    if (state === "busy") return t("La actualización ya está en marcha: mira el aviso de la ventana.");
    return t("Tienes la última versión ({version}).", { version });
  }

  async function checkUpdates() {
    if (!updates || isChecking) return;
    isChecking = true;
    updateResult = "";
    try {
      const status = await updates.check();
      updateResult = describeUpdate(status);
      foundUpdate = status.state === "available" ? status : null;
    } catch (error) {
      const failure = translateError(error);
      updateResult = t("No se pudieron buscar actualizaciones: {error}", { error: failure instanceof Error ? failure.message : String(failure) });
    } finally {
      isChecking = false;
    }
  }

  /** The host shows the progress in the window, which this dialog covers. */
  function startUpdate() {
    onClose();
    void updates?.start();
  }

  async function restore() {
    bodyRow.clear();
    codeRow.clear();
    shortcutsRow.clear();
    try {
      saveFailed = !(await preferences.reset());
    } catch {
      saveFailed = true;
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-label={t("Preferencias")}
    tabindex="-1"
    bind:this={dialog}
  >
    <h2>{t("Preferencias")}</h2>
    <div class="tabs" role="tablist" aria-label={t("Secciones")}>
      {#each TABS as id (id)}
        <button type="button" role="tab" id={`cn-pref-tab-${id}`} aria-controls={`cn-pref-panel-${id}`} aria-selected={tab === id} tabindex={tab === id ? 0 : -1} onclick={() => { tab = id; }}>{tabName(id)}</button>
      {/each}
    </div>
    <div class="body">
      <div class="panel" role="tabpanel" id="cn-pref-panel-general" aria-labelledby="cn-pref-tab-general" hidden={tab !== "general"}>
        <div class="row">
          <label for="cn-pref-language">{t("Idioma")}</label>
          <select
            class="cn-select"
            id="cn-pref-language"
            value={language ?? ""}
            onchange={(event) => { void update("language", event.currentTarget.value === "" ? null : event.currentTarget.value); }}
          >
            <option value="">{t("Idioma del sistema")}</option>
            {#each LANGUAGES as option (option.id)}
              <option value={option.id}>{option.name}</option>
            {/each}
          </select>
        </div>
        {#if updates}
          <div class="row">
            <span class="label">{t("Actualizaciones")}</span>
            {#if foundUpdate}
              <button type="button" id="cn-pref-updates" onclick={startUpdate}>{foundUpdate.canInstall ? t("Actualizar") : t("Descargar")}</button>
            {:else}
              <button type="button" id="cn-pref-updates" disabled={isChecking} onclick={checkUpdates}>{isChecking ? t("Buscando…") : t("Buscar actualizaciones")}</button>
            {/if}
          </div>
          <p class="result" role="status">{updateResult}</p>
        {/if}
        {#if hasGpuChoice}
          <div class="row">
            <span class="name"><label for="cn-pref-gpu">{t("Aceleración por GPU")}</label><InfoTip id="cn-pref-gpu-hint" text={t("Hace más fluidos los dibujos. Se aplica al volver a abrir carpinote. Si la ventana queda en blanco, ábrelo con CARPINOTE_GPU_COMPOSITING=0.")} /></span>
            <input
              id="cn-pref-gpu"
              type="checkbox"
              aria-describedby="cn-pref-gpu-hint"
              checked={isGpuOn}
              onchange={(event) => { void update("gpuCompositing", event.currentTarget.checked ? "on" : null); }}
            />
          </div>
        {/if}
        {#if clearExports}
          <div class="row">
            <span class="name"><span class="label">{t("Notas copiadas como exportación")}</span><InfoTip id="cn-pref-exports-hint" text={t("«Copiar» deja la nota y sus archivos en una carpeta de carpinote, que se borra sola a los 7 días. Al borrarla antes, las rutas que ya pegaste dejan de funcionar.")} /></span>
            <button type="button" id="cn-pref-exports" aria-describedby="cn-pref-exports-hint" disabled={isClearing} onclick={emptyExports}>{t("Borrar")}</button>
          </div>
          <p class="result" role="status">{exportsResult}</p>
        {/if}
      </div>
      <div class="panel" role="tabpanel" id="cn-pref-panel-appearance" aria-labelledby="cn-pref-tab-appearance" hidden={tab !== "appearance"}>
        <h3>{t("Colores")}</h3>
        <ThemePreference {preferences} onChange={(key, setting) => { void update(key, setting); }} />
        {#if hasIconChoice}
          <h3>{t("Icono")}</h3>
          <AppIconPreference {preferences} onChange={(icon) => { void update("appIcon", icon); }} />
        {/if}
        <h3>{t("Tipografía")}</h3>
        <FontPreference
          bind:this={bodyRow}
          preference="bodyFont"
          value={bodyFont}
          label={t("Tipografía del texto")}
          nameLabel={t("Nombre de la tipografía del texto")}
          suggestions={FONT_LIST_ID}
          onNaming={requestFonts}
          sample={t("El pingüino comió kiwi en Ñandubay. 0123456789")}
          onChange={(value) => { void update("bodyFont", value); }}
        />
        <FontPreference
          bind:this={codeRow}
          preference="codeFont"
          value={codeFont}
          label={t("Tipografía del código")}
          nameLabel={t("Nombre de la tipografía del código")}
          suggestions={FONT_LIST_ID}
          onNaming={requestFonts}
          sample={CODE_SAMPLE}
          onChange={(value) => { void update("codeFont", value); }}
        />
        <datalist id={FONT_LIST_ID}>
          {#each fontNames as name (name)}<option value={name}></option>{/each}
        </datalist>
      </div>
      <div class="panel" role="tabpanel" id="cn-pref-panel-writing" aria-labelledby="cn-pref-tab-writing" hidden={tab !== "writing"}>
        <div class="row">
          <label for="cn-pref-animations">{t("Animaciones al escribir")}</label>
          <input
            id="cn-pref-animations"
            type="checkbox"
            checked={areAnimationsOn}
            onchange={(event) => { void update("typingAnimations", event.currentTarget.checked ? null : "off"); }}
          />
        </div>
        <div class="row">
          <label for="cn-pref-link-chips">{t("Mostrar como chip los enlaces pegados")}</label>
          <input
            id="cn-pref-link-chips"
            type="checkbox"
            checked={arePastedLinksChips}
            onchange={(event) => { void update("pastedLinkChips", event.currentTarget.checked ? null : "off"); }}
          />
        </div>
      </div>
      <div class="panel" role="tabpanel" id="cn-pref-panel-shortcuts" aria-labelledby="cn-pref-tab-shortcuts" hidden={tab !== "shortcuts"}>
        <ShortcutsPreference
          bind:this={shortcutsRow}
          {preferences}
          onSaveFailed={(failed) => { saveFailed = failed; }}
        />
      </div>
    </div>
    {#if saveFailed}
      <p class="alert" role="alert">{t("No se pudieron guardar las preferencias. El cambio dura hasta cerrar carpinote.")}</p>
    {/if}
    <div class="buttons">
      <button type="button" onclick={restore}>{t("Restaurar todo")}</button>
      <button type="button" onclick={onClose}>{t("Cerrar")}</button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 150;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--cn-bg) 70%, transparent);
  }
  .dialog {
    display: flex;
    flex-direction: column;
    width: min(92vw, 520px);
    /* The same for every section, so that the dialog does not jump. */
    height: min(80vh, 520px);
    padding: 16px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
    color: var(--cn-fg);
    outline: none;
  }
  h2 { margin: 0 0 10px; font-size: 15px; font-weight: 600; }
  .tabs { display: flex; gap: 2px; margin-bottom: 14px; border-bottom: 1px solid var(--cn-line); }
  .tabs button { margin-bottom: -1px; border-color: transparent; border-bottom-width: 2px; border-radius: var(--cn-radius-ctl) var(--cn-radius-ctl) 0 0; }
  .tabs button[aria-selected="true"] { border-bottom-color: var(--cn-accent); color: var(--cn-fg); }
  .panel { display: flex; flex-direction: column; gap: 12px; }
  .panel[hidden] { display: none; }
  h3 { margin: 0; font-size: 12px; font-weight: 600; color: var(--cn-fg); }
  .panel :global(.theme:not(:first-child)) { margin-bottom: 8px; }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding-right: 14px;
    scrollbar-width: thin;
    scrollbar-color: var(--cn-line) transparent;
  }
  .body :global(.row) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 12px;
  }
  .body :global(.name) { display: flex; align-items: center; gap: 4px; }
  label, .label { color: var(--cn-fg-muted); }
  .result { margin: -4px 0 0; font-size: 12px; color: var(--cn-fg-muted); }
  .result:empty { display: none; }
  .body :global(select) { min-width: 160px; }
  input[type="checkbox"] { width: 16px; height: 16px; margin: 0; accent-color: var(--cn-accent); }
  .alert { margin: 10px 0 0; color: var(--cn-danger); font-size: 12px; }
  .buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
  button {
    padding: 5px 12px;
    font: inherit;
    font-size: 12px;
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
    border: 1px solid var(--cn-line);
    background: none;
    color: var(--cn-fg-muted);
  }
  button:hover { background: var(--cn-bg-hover); color: var(--cn-fg); }
  button:disabled { opacity: 0.5; cursor: default; }
  button:focus-visible { border-color: var(--cn-accent); outline: none; }
  .tabs button:focus-visible { border-color: var(--cn-accent); }
</style>
