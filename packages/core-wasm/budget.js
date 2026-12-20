// Pre-call checks that run in JS before wasm-bindgen copies arguments into WASM memory.
export const MEMORY_BUDGET_ERROR = "la nota no entra en la memoria del navegador";
export const MAX_BUFFER_ERROR =
  "la nota supera el tamaño máximo de un búfer y no entra en la memoria del navegador";

function checkedByteLength(value) {
  return typeof value?.byteLength === "number" ? value.byteLength : 0;
}

export function checkArchiveSize(byteLength, limits) {
  if (byteLength > limits.wasmMaxBufferBytes) throw new Error(MAX_BUFFER_ERROR);
  if (byteLength > limits.wasmMemoryBudget) throw new Error(MEMORY_BUDGET_ERROR);
}

export function checkPackInputs({ markdown, docJson, meta, metadataJson, assets, bundle }, limits) {
  const assetList = Array.isArray(assets) ? assets : [];
  let assetsBytes = 0;
  for (const asset of assetList) {
    const size = checkedByteLength(asset);
    if (size > limits.wasmMaxBufferBytes) throw new Error(MAX_BUFFER_ERROR);
    assetsBytes += size;
  }
  const bundleBytes = checkedByteLength(bundle);
  if (bundleBytes > limits.wasmMaxBufferBytes) throw new Error(MAX_BUFFER_ERROR);
  const textBytes = [markdown, docJson, meta, metadataJson].reduce(
    (total, text) => total + text.length * 3,
    0,
  );
  if (textBytes + assetsBytes + bundleBytes > limits.wasmMemoryBudget) {
    throw new Error(MEMORY_BUDGET_ERROR);
  }
}
