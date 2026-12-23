<script lang="ts">
  import { onMount } from "svelte";
  import { keepFocusInside } from "@/focus.ts";
  import { LANGUAGES, t, tn, translateError } from "@/i18n.ts";
  import AppIconPreference from "@/AppIconPreference.svelte";
  import InfoTip from "@/InfoTip.svelte";
  import FontPreference from "@/FontPreference.svelte";
  import { fontSuggestions } from "@/fonts.ts";
  import ShortcutsPreference from "@/ShortcutsPreference.svelte";
  import ThemePreference from "@/ThemePreference.svelte";
  import type { Language, NoteHostPreferences, NoteHostSystem } from "@/host.ts";

  const CODE_SAMPLE = 'if (a !== 0) return ["O0", "l1I"];';

  interface Props {
    preferences: NoteHostPreferences;
    listFonts?: NoteHostSystem["listFonts"];
    hasGpuChoice?: boolean;
    hasIconChoice?: boolean;
    clearExports?: NoteHostSystem["clearExports"];
    onClose?: () => void;
  }

  let { preferences, listFonts = undefined, hasGpuChoice = false, hasIconChoice = false, clearExports = undefined, onClose = () => {} }: Props = $props();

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
    <div class="body">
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
      <ThemePreference {preferences} onChange={(key, setting) => { void update(key, setting); }} />
      {#if hasIconChoice}
        <AppIconPreference {preferences} onChange={(icon) => { void update("appIcon", icon); }} />
      {/if}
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
      <datalist id={FONT_LIST_ID}>
        {#each fontNames as name (name)}<option value={name}></option>{/each}
      </datalist>
      <ShortcutsPreference
        bind:this={shortcutsRow}
        {preferences}
        onSaveFailed={(failed) => { saveFailed = failed; }}
      />
    </div>
    {#if saveFailed}
      <p class="alert" role="alert">{t("No se pudieron guardar las preferencias. El cambio dura hasta cerrar carpinote.")}</p>
    {/if}
    <div class="buttons">
      <button type="button" onclick={restore}>{t("Restaurar valores por defecto")}</button>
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
    max-height: 80vh;
    padding: 16px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
    color: var(--cn-fg);
    outline: none;
  }
  h2 { margin: 0 0 10px; font-size: 15px; font-weight: 600; }
  .body {
    display: flex;
    flex-direction: column;
    gap: 10px;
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
</style>
