<script lang="ts">
  import Icon from "@/ui/Icon.svelte";
  import InfoTip from "@/ui/InfoTip.svelte";
  import { hexColor } from "@/annotate/color.ts";
  import { t } from "@/i18n.ts";
  import { THEME_COLORS, activeTheme, customColors, isReadable, themeColors, watchSystemTheme, withColor } from "@/preferences/themes.ts";
  import type { NoteHostPreferences } from "@/host.ts";
  import type { ThemeColors } from "@/preferences/themes.ts";

  interface Props {
    preferences: Pick<NoteHostPreferences, "get">;
    onChange: (key: "theme" | "themeColors", value: unknown) => void;
  }

  let { preferences, onChange }: Props = $props();

  const theme = $derived.by(() => {
    watchSystemTheme();
    return activeTheme(preferences);
  });
  const custom = $derived(customColors(preferences, theme));
  const colors = $derived(themeColors(theme, custom));

  function nameOf(color: keyof ThemeColors) {
    if (color === "background") return t("Fondo");
    if (color === "text") return t("Texto");
    return t("Acento");
  }

  const setColor = (name: keyof ThemeColors, color: string | null) => onChange("themeColors", withColor(preferences.get("themeColors"), theme, name, color));

  /** A text that is not a color goes back to the current one. */
  function writeColor(name: keyof ThemeColors, input: HTMLInputElement) {
    const color = hexColor(input.value);
    if (color) setColor(name, color);
    else input.value = colors[name];
  }
</script>

<div class="theme">
  <div class="row">
    <span class="name"><label for="cn-pref-theme">{t("Tema")}</label><InfoTip id="cn-pref-theme-hint" text={theme === "light" ? t("Estos colores son los del tema claro.") : t("Estos colores son los del tema oscuro.")} /></span>
    <select class="cn-select" id="cn-pref-theme" aria-describedby="cn-pref-theme-hint" value={preferences.get("theme") ?? ""} onchange={(event) => onChange("theme", event.currentTarget.value || null)}>
      <option value="">{t("Oscuro")}</option>
      <option value="light">{t("Claro")}</option>
      <option value="system">{t("Tema del sistema")}</option>
    </select>
  </div>
  {#each THEME_COLORS as name (name)}
    <div class="row" data-color={name}>
      <span class="label">{nameOf(name)}</span>
      <span class="control">
        {#if custom[name]}
          <button type="button" title={t("Restaurar")} aria-label={t("Restaurar")} onclick={() => setColor(name, null)}><Icon name="reset" small /></button>
        {/if}
        <input type="color" aria-label={nameOf(name)} value={colors[name]} oninput={(event) => setColor(name, event.currentTarget.value)} />
        <input
          class="hex"
          aria-label={`${nameOf(name)} (${t("Color en hexadecimal")})`}
          value={colors[name]}
          maxlength="7"
          spellcheck="false"
          onchange={(event) => writeColor(name, event.currentTarget)}
        />
      </span>
    </div>
  {/each}
  {#if !isReadable(colors)}
    <p class="warning" role="status">{t("El texto se lee mal sobre ese fondo.")}</p>
  {/if}
</div>

<style>
  .theme { display: flex; flex-direction: column; gap: 6px; }
  label, .label { color: var(--cn-fg-muted); }
  .control { display: flex; align-items: center; gap: 6px; }
  input[type="color"] {
    width: 28px;
    height: 22px;
    padding: 2px;
    background: none;
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
  }
  .hex {
    /* WebKitGTK cuts the last digit when the padding counts in the width. */
    box-sizing: content-box;
    width: 8ch;
    padding: 3px 8px;
    font: 12px var(--cn-font-mono);
    color: var(--cn-fg);
    background: var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
  }
  input:focus-visible, button:focus-visible { border-color: var(--cn-accent); outline: none; }
  button {
    min-width: 26px;
    padding: 3px 6px;
    font: inherit;
    font-size: 12px;
    color: var(--cn-fg-muted);
    background: var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
  }
  button:hover { background: var(--cn-bg-hover); }
  .warning { margin: 0; font-size: 12px; color: var(--cn-warning); }
</style>
