// Desktop webview entry point: mounts the shared editor with DesktopHost and the editor's i18n.
import { t as editorT } from "capynote-editor";
import { createDesktopHost } from "./desktopHost.js";
import { createDesktopApp } from "./app.js";

const target = document.getElementById("app");
if (target) {
  const host = createDesktopHost({ translate: (text, params) => editorT(text, params) });
  const app = createDesktopApp({ host, target });
  void app.start();
}
