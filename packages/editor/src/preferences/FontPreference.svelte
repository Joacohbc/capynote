<script lang="ts">
  import { FALLBACKS, fontStack, isBuiltInFont, isFontInstalled, isFontName } from "@/preferences/fonts.ts";
  import { t } from "@/i18n.ts";

  interface Props {
    preference: "bodyFont" | "codeFont";
    value: string | null;
    label: string;
    nameLabel: string;
    sample: string;
    suggestions: string;
    onNaming: () => void;
    onChange: (value: string | null) => void;
  }

  let { preference, value, label, nameLabel, sample, suggestions, onNaming, onChange }: Props = $props();

  let isNaming = $state(false);
  let isInvalid = $state(false);

  const isInstalledName = $derived(value !== null && !isBuiltInFont(value));
  const choice = $derived(isNaming || isInstalledName ? "other" : value ?? "");
  const isMissing = $derived(isInstalledName && !isFontInstalled(value as string));

  function choose(option: string) {
    isInvalid = false;
    isNaming = option === "other";
    if (isNaming) onNaming();
    else onChange(option || null);
  }

  function rename(text: string) {
    const name = text.trim();
    isInvalid = name !== "" && !isFontName(name);
    if (!isInvalid) onChange(name || null);
  }

  export function clear() {
    isNaming = false;
    isInvalid = false;
  }
</script>

<div class="font">
  <div class="row">
    <span class="label">{label}</span>
    <select class="cn-select" aria-label={label} value={choice} onchange={(event) => choose(event.currentTarget.value)}>
      <option value="">{t("Predeterminada")}</option>
      <option value="sans">{t("Sans")}</option>
      <option value="serif">{t("Serif")}</option>
      <option value="mono">{t("Monoespaciada")}</option>
      <option value="other">{t("Otra instalada…")}</option>
    </select>
  </div>
  {#if choice === "other"}
    <input
      type="text"
      aria-label={nameLabel}
      aria-invalid={isInvalid}
      placeholder={t("Nombre de la fuente, por ejemplo Inter")}
      maxlength="80"
      spellcheck="false"
      autocomplete="off"
      list={suggestions}
      onfocus={onNaming}
      value={isInstalledName ? value : ""}
      onchange={(event) => rename(event.currentTarget.value)}
    />
  {/if}
  {#if isInvalid}
    <p class="hint">{t("Ese nombre de fuente no es válido.")}</p>
  {:else if isMissing}
    <p class="hint">{t("Esa fuente no está instalada en este equipo. Se usa la predeterminada.")}</p>
  {/if}
  <p class="sample" style:font-family={fontStack(value, FALLBACKS[preference]) ?? FALLBACKS[preference]}>{sample}</p>
</div>

<style>
  .font { display: flex; flex-direction: column; gap: 6px; }
  .label { color: var(--cn-fg-muted); }
  .sample {
    margin: 0;
    padding: 6px 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
  }
  .hint { margin: 0; font-size: 12px; color: var(--cn-warning); }
  input {
    padding: 4px 8px;
    font: inherit;
    font-size: 12px;
    color: var(--cn-fg);
    background: var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
  }
  input:focus-visible { border-color: var(--cn-accent); outline: none; }
  input[aria-invalid="true"] { border-color: var(--cn-danger); }
</style>
