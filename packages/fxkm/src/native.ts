/** Loads the platform-matching compiled `@fluxiq/fxkm` napi-rs `.node` binary. */

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NativeFxkmBinding } from "./types.ts";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..");

let cachedBinding: NativeFxkmBinding | null = null;

function resolveAddonPath(): string {
  const platformKey = `${process.platform}-${process.arch}`;
  const candidates = [
    join(pkgRoot, "native", `fxkm.${platformKey}.node`),
    join(pkgRoot, "target", "release", process.platform === "win32" ? "fxkm.dll" : process.platform === "darwin" ? "libfxkm.dylib" : "libfxkm.so")
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Native @fluxiq/fxkm addon not found for ${platformKey}. Checked: ${candidates.join(", ")}. Run \`npm run build:native\` inside packages/fxkm.`
  );
}

/** Returns the loaded native Rust addon binding. */
export function loadNativeFxkm(): NativeFxkmBinding {
  if (cachedBinding !== null) {
    return cachedBinding;
  }
  const addonPath = resolveAddonPath();
  cachedBinding = require(addonPath) as NativeFxkmBinding;
  return cachedBinding;
}
