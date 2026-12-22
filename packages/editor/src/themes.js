// Theme chosen by the user: dark (the default), light or the one of the system, and up to three
// colors of their own for each. The other tones are computed from those three.
import { createSubscriber } from "svelte/reactivity";
import { hexColor } from "@/annotate/color.js";
import { isDarkColor } from "@/editor/theme.js";

export const THEMES = ["light", "system"];
export const THEME_COLORS = ["background", "text", "accent"];

// Same values as theme.css: the color pickers need them before anything is customized.
export const DEFAULT_COLORS = {
  dark: { background: "#18181b", text: "#e4e4e7", accent: "#7aa2f7" },
  light: { background: "#fafafa", text: "#27272a", accent: "#3b6fd8" },
};

const VARIABLES = [
  "--cn-bg", "--cn-bg-card", "--cn-bg-app", "--cn-bg-raised",
  "--cn-fg", "--cn-fg-muted", "--cn-fg-faint",
  "--cn-accent", "--cn-accent-fg",
];
const READABLE_CONTRAST = 4.5;

const systemQuery = () => globalThis.matchMedia?.("(prefers-color-scheme: light)") ?? null;

/** Makes what reads the theme of the system in a component run again when it changes. */
export const watchSystemTheme = createSubscriber((update) => {
  const query = systemQuery();
  query?.addEventListener?.("change", update);
  return () => query?.removeEventListener?.("change", update);
});

/** The theme in use, "dark" or "light", which is also the one whose colors are edited. */
export function activeTheme(preferences, query = systemQuery()) {
  const theme = preferences.get("theme");
  if (theme === "system") return query?.matches ? "light" : "dark";
  return theme === "light" ? "light" : "dark";
}

/** The valid colors that the user chose for a theme. */
export function customColors(preferences, theme) {
  const stored = preferences.get("themeColors")?.[theme];
  const entries = THEME_COLORS.map((name) => [name, hexColor(stored?.[name])]);
  return Object.fromEntries(entries.filter(([, color]) => color));
}

/** Chosen colors of a theme completed with defaults that suit its background. */
export function themeColors(theme, custom) {
  const base = custom.background ? (isDarkColor(custom.background) ? "dark" : "light") : theme;
  return { ...DEFAULT_COLORS[base], ...custom };
}

/** The stored value after changing one color; null gives back the default. */
export function withColor(stored, theme, name, color) {
  const colors = { ...stored?.[theme] };
  if (color) colors[name] = color;
  else delete colors[name];
  const next = { ...stored, [theme]: colors };
  if (!Object.keys(colors).length) delete next[theme];
  return Object.keys(next).length ? next : null;
}

const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));

function mix(from, to, amount) {
  const target = channels(to);
  const mixed = channels(from).map((value, i) => Math.round(value + (target[i] - value) * amount));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function luminance(color) {
  const [r, g, b] = channels(color).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one, other) {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

export const isReadable = ({ background, text }) => contrast(background, text) >= READABLE_CONTRAST;

/** Editor variables that differ from theme.css. */
export function themeVariables(theme, custom) {
  const { background, text, accent } = themeColors(theme, custom);
  const isDark = isDarkColor(background);
  const variables = {};
  if (custom.background) {
    variables["--cn-bg"] = background;
    variables["--cn-bg-card"] = background;
    variables["--cn-bg-app"] = mix(background, "#000000", isDark ? 0.25 : 0.07);
    variables["--cn-bg-raised"] = mix(background, "#ffffff", isDark ? 0.04 : 0.6);
  }
  if (custom.background || custom.text) {
    variables["--cn-fg"] = text;
    variables["--cn-fg-muted"] = mix(text, background, 0.42);
    variables["--cn-fg-faint"] = mix(text, background, 0.65);
  }
  if (custom.accent) {
    variables["--cn-accent"] = accent;
    const inks = [DEFAULT_COLORS.dark.background, "#ffffff"];
    variables["--cn-accent-fg"] = contrast(accent, inks[0]) >= contrast(accent, inks[1]) ? inks[0] : inks[1];
  }
  return { isDark, variables };
}

/** Applies the theme now and after every change, also of the system; returns the function that stops. */
export function followTheme(preferences, root = globalThis.document.documentElement, query = systemQuery()) {
  const apply = () => {
    const theme = activeTheme(preferences, query);
    const { isDark, variables } = themeVariables(theme, customColors(preferences, theme));
    // Lines, hovers and states are translucent, so they depend on the real background.
    if (isDark) delete root.dataset.cnLight;
    else root.dataset.cnLight = "1";
    root.style.colorScheme = isDark ? "dark" : "light";
    for (const name of VARIABLES) {
      if (variables[name]) root.style.setProperty(name, variables[name]);
      else root.style.removeProperty(name);
    }
  };
  apply();
  const stop = preferences.subscribe(apply);
  query?.addEventListener?.("change", apply);
  return () => {
    stop();
    query?.removeEventListener?.("change", apply);
  };
}
