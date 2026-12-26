<script lang="ts">
  import InfoTip from "@/ui/InfoTip.svelte";
  import { APP_ICONS, appIconUrl, chosenAppIcon } from "@/preferences/appIcons.ts";
  import { t } from "@/i18n.ts";
  import type { AppIcon } from "@/preferences/appIcons.ts";
  import type { NoteHostPreferences } from "@/host.ts";

  interface Props {
    preferences: Pick<NoteHostPreferences, "get">;
    onChange: (value: AppIcon | null) => void;
  }

  let { preferences, onChange }: Props = $props();

  const chosen = $derived(chosenAppIcon(preferences));

  function nameOf(icon: AppIcon) {
    if (icon === "notepadDark") return t("Libreta oscura");
    if (icon === "notepadLight") return t("Libreta clara");
    if (icon === "notepadOrange") return t("Libreta con naranja");
    if (icon === "sheetDark") return t("Hoja oscura");
    if (icon === "sheetLight") return t("Hoja clara");
    return t("Hoja azul");
  }
</script>

<div class="row">
  <span class="name"><span class="label" id="cn-pref-icon">{t("Icono de la app")}</span><InfoTip id="cn-pref-icon-hint" text={t("El menú y el panel del sistema pueden tardar en mostrarlo, a veces hasta volver a iniciar sesión.")} /></span>
  <div class="choices" role="radiogroup" aria-labelledby="cn-pref-icon" aria-describedby="cn-pref-icon-hint">
    {#each APP_ICONS as icon (icon)}
      <label title={nameOf(icon)}>
        <input type="radio" name="cn-pref-icon" value={icon} aria-label={nameOf(icon)} checked={icon === chosen} onchange={() => onChange(icon === APP_ICONS[0] ? null : icon)} />
        <img src={appIconUrl(icon)} alt="" width="36" height="36" />
      </label>
    {/each}
  </div>
</div>

<style>
  .label { color: var(--cn-fg-muted); }
  /* Notepads in the first row, sheets in the second. */
  .choices { display: grid; grid-template-columns: repeat(3, auto); gap: 4px; }
  label {
    position: relative;
    padding: 4px;
    border: 1px solid transparent;
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
  }
  label:hover { background: var(--cn-bg-hover); }
  label:has(:checked) { border-color: var(--cn-accent); background: var(--cn-bg-selected); }
  label:has(:focus-visible) { outline: 2px solid var(--cn-accent); }
  input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
  img { display: block; }
</style>
