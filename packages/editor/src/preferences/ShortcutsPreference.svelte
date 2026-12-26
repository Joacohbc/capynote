<script lang="ts">
  import Icon from "@/ui/Icon.svelte";
  import { onMount } from "svelte";
  import { t } from "@/i18n.ts";
  import { SHORTCUTS, bindingOf, checkBinding, isMacPlatform, resolveShortcuts, shortcutLabel } from "@/preferences/shortcuts.ts";
  import type { NoteHostPreferences } from "@/host.ts";
  import type { ShortcutOverrides } from "@/preferences/shortcuts.ts";

  interface Props {
    preferences: NoteHostPreferences;
    onSaveFailed?: (failed: boolean) => void;
  }

  interface Alert {
    id: string;
    reason: string;
    by?: string;
  }

  let { preferences, onSaveFailed = () => {} }: Props = $props();

  const GROUPS = ["app", "note", "format", "blocks", "annotator"];
  const SECTIONS = GROUPS.map((group) => ({
    id: group,
    actions: SHORTCUTS.filter((shortcut) => shortcut.group === group),
  }));

  // svelte-ignore state_referenced_locally
  let stored = $state.raw<unknown>(preferences.get("shortcuts"));
  let recording = $state<string | null>(null);
  let alert = $state<Alert | null>(null);
  const resolved = $derived(resolveShortcuts(stored));

  function onSubscribe() {
    stored = preferences.get("shortcuts");
  }

  onMount(() => preferences.subscribe(onSubscribe));

  function keyListener(node: HTMLElement, id: string) {
    const onKey = (event: KeyboardEvent) => onKeyDown(event, id);
    const onBlur = () => {
      if (recording === id) cancelRecording();
    };
    node.addEventListener("keydown", onKey);
    node.addEventListener("blur", onBlur);
    return {
      destroy() {
        node.removeEventListener("keydown", onKey);
        node.removeEventListener("blur", onBlur);
      },
    };
  }

  export function clear() {
    recording = null;
    alert = null;
  }

  function groupName(group: string) {
    if (group === "app") return t("Aplicación");
    if (group === "note") return t("Nota");
    if (group === "format") return t("Formato");
    if (group === "blocks") return t("Bloques");
    if (group === "annotator") return t("Anotador");
    return group;
  }

  function nameOf(id: string) {
    switch (id) {
      case "save": return t("Guardar");
      case "saveAs": return t("Guardar como…");
      case "open": return t("Abrir");
      case "new": return t("Nueva nota");
      case "preferences": return t("Preferencias");
      case "undo": return t("Deshacer");
      case "redo": return t("Rehacer");
      case "pastePlain": return t("Pegar sin formato");
      case "link": return t("Link");
      case "copyExport": return t("Copiar como exportación");
      case "exportPdf": return t("Exportar como PDF");
      case "exportZip": return t("Exportar como ZIP");
      case "attachments": return t("Adjuntos");
      case "history": return t("Historial");
      case "bold": return t("Negrita");
      case "italic": return t("Itálica");
      case "underline": return t("Subrayado");
      case "strike": return t("Tachado");
      case "code": return t("Código");
      case "clearFormatting": return t("Limpiar formato");
      case "paragraph": return t("Texto");
      case "heading1": return t("Título {level}", { level: 1 });
      case "heading2": return t("Título {level}", { level: 2 });
      case "heading3": return t("Título {level}", { level: 3 });
      case "heading4": return t("Título {level}", { level: 4 });
      case "heading5": return t("Título {level}", { level: 5 });
      case "heading6": return t("Título {level}", { level: 6 });
      case "bullet": return t("Viñetas");
      case "numbered": return t("Numerada");
      case "check": return t("Checks");
      case "indent": return t("Sangría");
      case "outdent": return t("Quitar sangría");
      case "tool.arrow": return t("Flecha");
      case "tool.rect": return t("Rectángulo");
      case "tool.pen": return t("Lápiz");
      case "tool.text": return t("Texto");
      case "tool.number": return t("Numerar");
      case "tool.pixelate": return t("Pixelar");
      case "tool.crop": return t("Recortar");
      case "tool.expand": return t("Agregar espacio");
      case "tool.erase": return t("Borrar trazo");
      case "tool.pick": return t("Cuentagotas");
      default: return id;
    }
  }

  function currentOverrides() {
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  }

  function sameKeys(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && left.every((key, index) => key === right[index]);
  }

  function effectiveOverrides() {
    const source = currentOverrides();
    const current = resolveShortcuts(source);
    const next: Partial<ShortcutOverrides> = {};
    for (const shortcut of SHORTCUTS) {
      if (!Object.prototype.hasOwnProperty.call(source, shortcut.id)) continue;
      const keys = current.keysOf(shortcut.id);
      if (sameKeys(keys, shortcut.keys)) continue;
      next[shortcut.id] = keys.length ? keys[0] : "";
    }
    return next;
  }

  function matchesDefault(id: string, value: string) {
    const keys = SHORTCUTS.find((shortcut) => shortcut.id === id)?.keys ?? [];
    if (keys.length === 0) return value === "";
    if (keys.length === 1) return keys[0] === value;
    return false;
  }

  function isOverridden(id: string) {
    if (!Object.prototype.hasOwnProperty.call(currentOverrides(), id)) return false;
    const keys = SHORTCUTS.find((shortcut) => shortcut.id === id)?.keys ?? [];
    return !sameKeys(resolved.keysOf(id), keys);
  }

  function keyText(id: string) {
    if (recording === id) return t("Pulsa la combinación…");
    const keys = resolved.keysOf(id);
    if (!keys.length) return t("Sin atajo");
    const isMac = isMacPlatform();
    return keys.map((key) => shortcutLabel(key, { isMac })).join(", ");
  }

  function alertText(entry: Alert) {
    if (entry.reason === "taken") return t("Ya la usa «{action}».", { action: nameOf(entry.by as string) });
    if (entry.reason === "reserved") return t("Está reservada por el sistema.");
    if (entry.reason === "modifier") return t("Usa Ctrl o Alt, o una tecla de función.");
    if (entry.reason === "single") return t("Usa una sola letra o número.");
    return "";
  }

  async function saveOverrides(next: Partial<ShortcutOverrides>) {
    const value = Object.keys(next).length ? next : null;
    let failed = false;
    try {
      failed = !(await preferences.set("shortcuts", value));
    } catch {
      failed = true;
    }
    onSaveFailed(failed);
  }

  async function commit(id: string, value: string) {
    recording = null;
    alert = null;
    const next = effectiveOverrides();
    if (matchesDefault(id, value)) delete next[id];
    else next[id] = value;
    await saveOverrides(next);
  }

  function startRecording(id: string, event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }) {
    recording = id;
    alert = null;
    event.currentTarget.focus();
  }

  function cancelRecording() {
    recording = null;
    alert = null;
  }

  function onKeyDown(event: KeyboardEvent, id: string) {
    if (recording !== id) return;
    if (event.key === "Tab") {
      cancelRecording();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelRecording();
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation();
      void commit(id, "");
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.isComposing) return;
    const binding = bindingOf(event);
    if (!binding) return;
    const result = checkBinding(id, binding, currentOverrides());
    if (!result.ok) {
      recording = null;
      alert = { id, reason: result.reason, by: result.by };
      return;
    }
    void commit(id, binding);
  }

  async function restore(id: string) {
    const shortcut = SHORTCUTS.find((entry) => entry.id === id);
    if (!shortcut) return;
    for (const binding of shortcut.keys) {
      const result = checkBinding(id, binding, currentOverrides());
      if (!result.ok) {
        alert = { id, reason: result.reason, by: result.by };
        return;
      }
    }
    recording = null;
    alert = null;
    const next = effectiveOverrides();
    delete next[id];
    await saveOverrides(next);
  }
</script>

<div class="shortcuts">
  {#each SECTIONS as section (section.id)}
    <section class="group" aria-label={groupName(section.id)}>
      <h3>{groupName(section.id)}</h3>
      {#each section.actions as action (action.id)}
        <div class="shortcut" data-shortcut={action.id}>
          <span class="name">{nameOf(action.id)}</span>
          <span class="control">
            <button
              type="button"
              class="key"
              class:recording={recording === action.id}
              use:keyListener={action.id}
              onclick={(event) => startRecording(action.id, event)}
            >{keyText(action.id)}</button>
            {#if isOverridden(action.id)}
              <button
                type="button"
                class="restore"
                title={t("Restaurar")}
                aria-label={t("Restaurar")}
                onclick={() => { void restore(action.id); }}
              ><Icon name="reset" small /></button>
            {/if}
          </span>
          {#if alert?.id === action.id}
            <p class="alert" role="alert">{alertText(alert)}</p>
          {/if}
        </div>
      {/each}
    </section>
  {/each}
</div>

<style>
  .shortcuts { display: flex; flex-direction: column; gap: 12px; }
  .group { display: flex; flex-direction: column; gap: 4px; }
  h3 { margin: 0; font-size: 12px; font-weight: 600; color: var(--cn-fg-muted); }
  .shortcut {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 10px;
    font-size: 12px;
  }
  .name { color: var(--cn-fg); }
  .control { display: flex; align-items: center; gap: 4px; }
  button {
    padding: 3px 8px;
    font: inherit;
    font-size: 12px;
    color: var(--cn-fg);
    background: var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
  }
  button:hover { background: var(--cn-bg-hover); }
  button:focus-visible { border-color: var(--cn-accent); outline: none; }
  .key { min-width: 110px; text-align: center; }
  .key.recording { border-color: var(--cn-accent); color: var(--cn-accent); }
  .restore { min-width: 26px; padding: 3px 6px; text-align: center; color: var(--cn-fg-muted); }
  .alert { flex-basis: 100%; margin: 0; color: var(--cn-danger); font-size: 11px; text-align: right; }
</style>
