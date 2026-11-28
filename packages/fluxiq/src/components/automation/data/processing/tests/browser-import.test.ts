import { build } from "esbuild";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

describe("portable public component processing entry", () => {
  it("bundles the real public entry without framework or Node imports and executes without Node globals", async () => {
    const built = await build({
      stdin: {
        contents: 'import { extractRegex, selectJsonValues } from "fluxiq/components/automation"; export function proof() { return { selected: selectJsonValues({items:[1,null]}, [{key:"items"},{each:true}]).length, text: extractRegex("abc", "[a-z]+").matches[0].text, process: typeof globalThis.process, require: typeof globalThis.require }; }',
        resolveDir: process.cwd(), sourcefile: "portable-processing-proof.ts"
      },
      tsconfigRaw: { compilerOptions: {} },
      bundle: true, platform: "browser", format: "iife", globalName: "ProcessingProof", write: false, metafile: true, target: "es2022"
    });
    const inputs = Object.keys(built.metafile!.inputs).map((path) => path.replaceAll("\\", "/"));
    expect(inputs.some((path) => path.endsWith("dist/components/automation/index.js"))).toBe(true);
    // The existing public node catalogue also exports pure ask declarations.
    // They contain constants and an effect envelope constructor, not I/O.
    const interaction = ["request", "effect", "index"].map((name) => `dist/runtime/interaction/${name}.js`);
    const unexpected = inputs.filter((path) => path.includes("/framework/") || path.includes("/engine/") || (path.includes("/runtime/") && !interaction.some((allowed) => path.endsWith(allowed))));
    expect(unexpected).toEqual([]);
    for (const [path, input] of Object.entries(built.metafile!.inputs)) {
      if (!path.replaceAll("\\", "/").includes("/components/automation/data/processing/")) continue;
      expect(input.imports.filter((item) => /\/(?:runtime|framework|engine)\//u.test(item.path.replaceAll("\\", "/")))).toEqual([]);
    }
    expect(Object.values(built.metafile!.outputs).flatMap((output) => output.imports.filter((item) => item.external))).toEqual([]);
    const result = runInNewContext(`${built.outputFiles[0]!.text}\nJSON.stringify(ProcessingProof.proof())`, { TextEncoder, TextDecoder, AbortController });
    expect(JSON.parse(result)).toEqual({ selected: 2, text: "abc", process: "undefined", require: "undefined" });
  });
});
