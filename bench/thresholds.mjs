// Single place for the performance budgets documented in .docs/releases.md.
export const THRESHOLDS = Object.freeze({
  wasmGzipBytes: 300 * 1024,
  keypressMedianMs: 8,
  keypressP95Ms: 16,
  open250MiBMs: 4000,
  save250MiBMs: 8000,
  carpinoteHtmlTimeToTypeMs: 2000,
});

export function reportMetric(label, value, budgetMs, unit = "ms") {
  const passed = value <= budgetMs;
  const formatted = unit === "ms" ? `${value.toFixed(2)} ms` : `${Math.round(value)} ${unit}`;
  const budgetText = unit === "ms" ? `<= ${budgetMs} ms` : `<= ${Math.round(budgetMs)} ${unit}`;
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}: ${formatted} (budget ${budgetText})`);
  if (!passed) process.exitCode = 1;
  return passed;
}
