import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { init, inspect, limits, open } from "../index.ts";

const packageDir = join(import.meta.dirname, "..");
const types = readFileSync(join(packageDir, "types.ts"), "utf8").replaceAll("\r\n", "\n");
const archive = readFileSync(join(packageDir, "../../crates/carpinote-core/tests/fixtures/v3-images/expected.capynote"));

beforeAll(() => init(readFileSync(join(packageDir, "pkg/carpinote_core_wasm_bg.wasm"))));

function declaredFields(name) {
  const body = new RegExp(`^export interface ${name} \\{\\n(.*?)^\\}`, "ms").exec(types)[1];
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map(([, field]) => field).sort();
}

// The compiler trusts the declared shapes of what Rust returns, so the real values are checked here.
it("declares exactly the fields that the core returns", () => {
  const opened = open(archive);
  const real = { Limits: limits(), OpenedArchive: opened, ArchiveAsset: opened.assets[0], Inspection: inspect(archive) };
  for (const [name, value] of Object.entries(real)) expect(declaredFields(name), name).toEqual(Object.keys(value).sort());
});
