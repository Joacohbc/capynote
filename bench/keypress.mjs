// Measures the JS keystroke path (beforeinput + DOM input handler + reactive flush) in the built
// editor inside carpinote.html, with a 60-block note so decoration and state sync cover a real DOM.
import {
  createTextBlock,
  openCarpinoteHtml,
  placeCaretAtEnd,
  typeOnce,
} from "./lib/carpinote-app.mjs";
import { THRESHOLDS, reportMetric } from "./thresholds.mjs";

const BLOCKS = 60;
const WARMUP_KEYS = 30;
const MEASURED_KEYS = 300;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

const app = await openCarpinoteHtml();
try {
  const { doc } = await app.openNewNote();
  const firstParagraph = doc.querySelector("p");
  if (!firstParagraph) throw new Error("new note has no paragraph");
  firstParagraph.textContent = "";
  const firstText = doc.ownerDocument.createTextNode("");
  firstParagraph.appendChild(firstText);
  for (let index = 1; index < BLOCKS; index += 1) {
    createTextBlock(app.window, doc, index);
  }
  placeCaretAtEnd(app.window, firstText);

  for (let index = 0; index < WARMUP_KEYS; index += 1) {
    await typeOnce(app.window, doc, firstText, ALPHABET[index % ALPHABET.length]);
  }

  const samples = [];
  for (let index = 0; index < MEASURED_KEYS; index += 1) {
    const char = ALPHABET[(index * 7 + 3) % ALPHABET.length];
    samples.push(await typeOnce(app.window, doc, firstText, char));
  }

  const sorted = [...samples].sort((left, right) => left - right);
  const median = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const expectedChars = WARMUP_KEYS + MEASURED_KEYS;
  if (firstText.data.length !== expectedChars) {
    throw new Error(`keystroke benchmark lost input: expected ${expectedChars} chars, got ${firstText.data.length}`);
  }
  if (doc.querySelector(".error")) throw new Error("editor rendered an error while typing");

  console.log(`keypress latency: ${BLOCKS} blocks, ${WARMUP_KEYS} warmup + ${MEASURED_KEYS} measured keys`);
  reportMetric("keypress median", median, THRESHOLDS.keypressMedianMs);
  reportMetric("keypress p95", p95, THRESHOLDS.keypressP95Ms);
  console.log(`keypress max: ${sorted[sorted.length - 1].toFixed(2)} ms (informational)`);
} finally {
  await app.close();
}
