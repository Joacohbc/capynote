import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootDir = resolve(packageDir, "../..");
const outDir = join(packageDir, "pkg");
const outName = "carpinote_core_wasm";
const cargoWasm = join(rootDir, "target/wasm32-unknown-unknown/release/carpinote_wasm.wasm");

function run(command, args) {
  const result = spawnSync(command, args, { cwd: rootDir, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    throw new Error(`${command} failed with exit code ${result.status}`);
  }
}

function lockedWasmBindgenVersion() {
  const lock = readFileSync(join(rootDir, "Cargo.lock"), "utf8");
  const match = /name = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(lock);
  if (!match) throw new Error("wasm-bindgen version not found in Cargo.lock");
  return match[1];
}

function checkWasmBindgen() {
  const expected = lockedWasmBindgenVersion();
  const probe = spawnSync("wasm-bindgen", ["--version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    throw new Error(
      `wasm-bindgen CLI not found or failed; install wasm-bindgen-cli --version ${expected} --locked inside the devcontainer`,
    );
  }
  const match = /^wasm-bindgen\s+(\S+)/.exec((probe.stdout ?? "").trim());
  if (!match) {
    throw new Error(`could not parse wasm-bindgen --version output: ${probe.stdout ?? ""}`);
  }
  const installed = match[1];
  if (installed !== expected) {
    throw new Error(
      `wasm-bindgen CLI ${installed} does not match Cargo.lock ${expected}; install wasm-bindgen-cli --version ${expected} --locked inside the devcontainer`,
    );
  }
}

run("cargo", ["build", "--target", "wasm32-unknown-unknown", "--release", "-p", "carpinote-wasm"]);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

checkWasmBindgen();
run("wasm-bindgen", ["--target", "web", "--out-dir", outDir, "--out-name", outName, cargoWasm]);

const wasmPath = join(outDir, `${outName}_bg.wasm`);
const wasmOptVersion = spawnSync("wasm-opt", ["--version"], { encoding: "utf8" });
const wasmOptNumber = /wasm-opt version (\d+)/.exec(wasmOptVersion.stdout ?? "");
if (wasmOptVersion.error || wasmOptVersion.status !== 0 || !wasmOptNumber) {
  console.log("wasm-opt not found; keeping the unoptimized wasm");
} else if (Number(wasmOptNumber[1]) < 134) {
  console.log(`skipping wasm-opt ${wasmOptNumber[1]}: it does not support externref tables`);
} else {
  const optimized = join(outDir, `${outName}_bg.opt.wasm`);
  run("wasm-opt", ["-Oz", "-o", optimized, wasmPath]);
  renameSync(optimized, wasmPath);
}

const raw = statSync(wasmPath).size;
const gzip = gzipSync(readFileSync(wasmPath)).length;
console.log(`wasm size: ${raw} bytes raw, ${gzip} bytes gzip (budget 300 KB gzip)`);
if (gzip >= 300 * 1024) {
  throw new Error(`wasm gzip size ${gzip} bytes exceeds the 300 KB budget`);
}
