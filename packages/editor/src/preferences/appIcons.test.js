// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import { APP_ICONS, appIconUrl, followAppIcon, showTabIcon } from "@/preferences/appIcons.ts";
import { createPreferences } from "@/preferences/preferences.ts";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";

const files = import.meta.glob("/src/icons/app/*.svg", { query: "?raw", import: "default", eager: true });
const webIcon = import.meta.glob("../../../../apps/web/public/icon.svg", { query: "?raw", import: "default", eager: true });
const desktopIcons = import.meta.glob("../../../../apps/desktop/src-tauri/icons/choices/*.png", { query: "?url", import: "default" });

afterEach(() => { document.head.replaceChildren(); document.body.replaceChildren(); });

it("has one drawing per icon, also on the desktop, and the web starts with the default", () => {
  const names = (paths) => Object.keys(paths).map((path) => path.slice(path.lastIndexOf("/") + 1, -4)).sort();
  expect(names(files)).toEqual([...APP_ICONS].sort());
  expect(names(desktopIcons)).toEqual([...APP_ICONS].sort());
  expect(Object.values(webIcon)).toEqual([files[`/src/icons/app/${APP_ICONS[0]}.svg`]]);
});

it("shows the default icon, then each new choice once", async () => {
  const preferences = createPreferences();
  const show = vi.fn();
  const stop = followAppIcon(preferences, show);
  await preferences.set("appIcon", "sheetBlue");
  await preferences.set("theme", "light");
  await preferences.reset();
  stop();
  await preferences.set("appIcon", "notepadLight");
  expect(show.mock.calls).toEqual([["notepadDark"], ["sheetBlue"], ["notepadDark"]]);
  expect(() => preferences.set("appIcon", "other")).toThrow();
});

it("changes the icon of the tab without adding another", () => {
  showTabIcon("notepadLight");
  showTabIcon("notepadOrange");
  const links = document.querySelectorAll('link[rel="icon"]');
  expect(links.length).toBe(1);
  expect(links[0].getAttribute("href")).toBe(appIconUrl("notepadOrange"));
});

it("offers the icons only where the host can show them", async () => {
  const preferences = createPreferences();
  const open = (props) => {
    const component = mount(PreferencesDialog, { target: document.body, props: { preferences, ...props } });
    flushSync();
    return () => unmount(component);
  };
  const choices = () => [...document.querySelectorAll('input[name="cn-pref-icon"]')];
  const closeWithout = open({});
  expect(choices()).toEqual([]);
  closeWithout();
  const close = open({ hasIconChoice: true });
  expect(choices().map((input) => [input.value, input.checked])).toEqual(APP_ICONS.map((icon, index) => [icon, index === 0]));
  choices()[2].click();
  flushSync();
  expect(preferences.get("appIcon")).toBe("notepadOrange");
  choices()[0].click();
  flushSync();
  expect(preferences.get("appIcon")).toBe(null);
  close();
});
