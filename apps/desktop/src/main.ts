// Desktop webview entry point: mounts the shared editor with DesktopHost and the editor's i18n.
import { getLang, t as editorT } from "carpinote-editor";
import { createDesktopHost } from "@/desktopHost.ts";
import { applySystemLang, createDesktopApp } from "@/app.ts";

applySystemLang();

const target = document.getElementById("app");
if (target) {
  const host = createDesktopHost({
    translate: (text, params) => editorT(text, params),
    lang: getLang(),
  });
  const app = createDesktopApp({ host, target });
  void app.start();
}
