// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";
import { createPreferences } from "@/preferences/preferences.ts";

let close = () => {};
afterEach(() => close());

function open(props) {
  const component = mount(PreferencesDialog, { target: document.body, props: { preferences: createPreferences(), ...props } });
  flushSync();
  close = () => unmount(component);
}
const button = () => document.querySelector("#cn-pref-updates");
async function press() {
  button().click();
  await new Promise((resolve) => setTimeout(resolve));
  flushSync();
}

it("offers updates only where the host can look for them", () => {
  open({});
  expect(button()).toBeNull();
});

it("offers the download when the host cannot install the version", async () => {
  const updates = { check: vi.fn(async () => ({ state: "available", version: "2.0.0", canInstall: false })), start: vi.fn() };
  const onClose = vi.fn();
  open({ updates, onClose });
  await press();
  expect(document.body.textContent).toContain("Nueva versión 2.0.0 disponible");
  expect(button().textContent).toBe("Descargar");
  await press();
  expect(updates.start).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it("says why it could not look for updates and allows trying again", async () => {
  open({ updates: { check: async () => { throw new Error("sin red"); }, start: vi.fn() } });
  await press();
  expect(document.body.textContent).toContain("No se pudieron buscar actualizaciones: sin red");
  expect(button().disabled).toBe(false);
});
