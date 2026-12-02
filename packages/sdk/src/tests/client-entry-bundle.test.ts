// The browser proof of `@fluxiq/sdk/client` (I-8): bundled by esbuild for the browser platform, it must build
// with no error, reach no Node built-in, and read no `process`. The Node entry is bundled the same way as the
// control: it must fail, which shows the check can see what it is looking for.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type BuildResult, type Plugin } from "esbuild";
import { describe, expect, it } from "vitest";

const SDK_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONTRACTS_SRC = fileURLToPath(new URL("../../../contracts/src/", import.meta.url));
// esbuild runs `onResolve` filters as Go regular expressions, which take no `u` flag.
const CONTRACTS = /^@fluxiq\/contracts\/(.+)$/;

/** `@fluxiq/contracts/<subpath>` from source, as the workspace's own type check and tests resolve it. */
const contractsFromSource: Plugin = {
  name: "contracts-from-source",
  setup(bundler) {
    bundler.onResolve({ filter: CONTRACTS }, (args) => ({ path: path.join(CONTRACTS_SRC, `${CONTRACTS.exec(args.path)?.[1] ?? ""}.ts`) }));
  }
};

function bundle(entry: string): Promise<BuildResult<{ write: false; metafile: true }>> {
  return build({ absWorkingDir: SDK_ROOT, entryPoints: [`src/${entry}`], bundle: true, platform: "browser", format: "esm", write: false, metafile: true, logLevel: "silent", plugins: [contractsFromSource] });
}

describe("the client entry in a browser bundle", () => {
  it("builds for the browser with no Node built-in, no process and no Node-only module", async () => {
    const result = await bundle("client.ts");
    expect(result.errors).toEqual([]);
    // Inputs are relative to the package root: `src/...` is this package, `../contracts/src/...` the contracts.
    const inputs = Object.keys(result.metafile.inputs).map((input) => input.replaceAll("\\", "/"));
    expect(inputs).toContain("src/client.ts");
    expect(inputs).toContain("src/connection/link-to-server.ts");
    expect(inputs.filter((input) => input.startsWith("node:") || /^src\/(?:keys|node|cli)\//u.test(input))).toEqual([]);
    const text = result.outputFiles.map((file) => file.text).join("\n");
    expect(text).not.toMatch(/\bprocess\s*\.|\brequire\s*\(\s*["']node:/u);
    expect(text).toMatch(/Bearer /u);
  }, 60_000);

  it("refuses the Node entry for the browser, as the control", async () => {
    await expect(bundle("index.ts")).rejects.toThrow(/node:/u);
  }, 60_000);
});
