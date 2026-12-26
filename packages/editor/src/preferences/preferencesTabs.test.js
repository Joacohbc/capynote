// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { expect, it } from "vitest";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";
import { createPreferences } from "@/preferences/preferences.ts";

it("shows one section at a time and moves between them with the arrows", () => {
  const component = mount(PreferencesDialog, { target: document.body, props: { preferences: createPreferences() } });
  flushSync();
  const shown = () => [...document.querySelectorAll('[role="tabpanel"]')].filter((panel) => !panel.hidden).map((panel) => panel.id);
  const press = (key, extra = {}) => {
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
    flushSync();
  };
  expect(shown()).toEqual(["cn-pref-panel-general"]);
  document.querySelector("#cn-pref-tab-appearance").click();
  flushSync();
  expect(shown()).toEqual(["cn-pref-panel-appearance"]);
  document.querySelector("#cn-pref-tab-appearance").focus();
  press("ArrowRight");
  expect(shown()).toEqual(["cn-pref-panel-writing"]);
  expect(document.activeElement.id).toBe("cn-pref-tab-writing");
  press("End");
  press("ArrowRight");
  expect(shown()).toEqual(["cn-pref-panel-general"]);

  const buttons = [...document.querySelectorAll('[role="dialog"] button')];
  press("Tab", { shiftKey: true });
  expect(document.activeElement).toBe(buttons.at(-1));
  press("Tab");
  expect(document.activeElement.id).toBe("cn-pref-tab-general");
  unmount(component);
});
