// Measures time-to-type for the self-contained apps/web/dist/carpinote.html: parse the HTML,
// run the inline module script, click "Nueva nota", wait until the editor accepts an input event.
import { openCarpinoteHtml, placeCaretAtEnd, typeOnce } from "./lib/carpinote-app.mjs";
import { THRESHOLDS, reportMetric } from "./thresholds.mjs";

const started = performance.now();
const app = await openCarpinoteHtml();
try {
  const { doc, readyMs } = await app.openNewNote();
  const paragraph = doc.querySelector("p") ?? doc.firstElementChild;
  if (!paragraph) throw new Error("new note in carpinote.html has no block");
  paragraph.textContent = "";
  const text = doc.ownerDocument.createTextNode("");
  paragraph.appendChild(text);
  placeCaretAtEnd(app.window, text);
  const typingMs = await typeOnce(app.window, doc, text, "a");
  const totalMs = performance.now() - started;
  if (text.data !== "a") throw new Error("carpinote.html did not accept the first keystroke");
  if (doc.querySelector(".error")) throw new Error("carpinote.html rendered an error after typing");

  console.log(`carpinote.html: parse+eval ${app.parsedMs.toFixed(2)} ms, new note ready ${readyMs.toFixed(2)} ms, first key ${typingMs.toFixed(2)} ms`);
  reportMetric("carpinote.html time-to-type", totalMs, THRESHOLDS.carpinoteHtmlTimeToTypeMs);
} finally {
  await app.close();
}
