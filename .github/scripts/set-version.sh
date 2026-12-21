#!/usr/bin/env bash
# Stamps a version into the workspace, the Tauri config and every frontend package. Runs in the
# CI checkout only: the repository keeps its own version. Uses node so it behaves the same on
# Linux, macOS and Windows (Git Bash).
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "usage: set-version.sh <version>" >&2
  exit 1
fi

version="$1"
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "invalid version: $version (expected semver like 1.2.3 or 1.2.3-beta.1)" >&2
  exit 1
fi

node -e '
const fs = require("node:fs");
const version = process.argv[1];

const mustRead = (path) => {
  if (!fs.existsSync(path)) throw new Error(`missing file: ${path}`);
  return fs.readFileSync(path, "utf8");
};
const write = (path, text) => fs.writeFileSync(path, text);

const cargoText = mustRead("Cargo.toml");
const eol = cargoText.includes("\r\n") ? "\r\n" : "\n";
const cargo = cargoText.split(/\r?\n/);
let inWorkspace = false;
let stampedCargo = false;
for (let i = 0; i < cargo.length; i += 1) {
  const line = cargo[i];
  if (/^\s*\[/.test(line)) {
    inWorkspace = /^\[workspace\.package\]\s*$/.test(line);
  } else if (inWorkspace && /^version\s*=\s*"[^"]*"\s*$/.test(line)) {
    cargo[i] = `version = "${version}"`;
    stampedCargo = true;
    break;
  }
}
if (!stampedCargo) throw new Error("version not found under [workspace.package] in Cargo.toml");
write("Cargo.toml", cargo.join(eol));

const jsonFiles = [
  "apps/desktop/src-tauri/tauri.conf.json",
  "package.json",
  "apps/desktop/package.json",
  "apps/web/package.json",
  "packages/core-wasm/package.json",
  "packages/editor/package.json",
];
for (const path of jsonFiles) {
  const text = mustRead(path);
  let replaced = false;
  const next = text.replace(/^([ \t]*"version"[ \t]*:[ \t]*")[^"\r\n]*(")/m, (_, prefix, suffix) => {
    replaced = true;
    return `${prefix}${version}${suffix}`;
  });
  if (!replaced) throw new Error(`version not found in ${path}`);
  write(path, next);
}
' "$version"
