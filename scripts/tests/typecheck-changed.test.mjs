import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { typecheckChanged } from "../typecheck-changed.mjs";

// A throwaway project under the repository's node_modules, so `typescript` resolves from it.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function project() {
  const dir = path.join(repo, "node_modules", ".cache", `typecheck-changed-test-${process.pid}-${Date.now()}`);
  mkdirSync(path.join(dir, "src"), { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "typecheck-changed-test", private: true, type: "module" }));
  writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, module: "NodeNext", moduleResolution: "NodeNext", target: "ES2022", allowImportingTsExtensions: true, noEmit: true, composite: true }, include: ["src"] }));
  writeFileSync(path.join(dir, "src", "broken.ts"), "export const count: number = \"three\";\n");
  writeFileSync(path.join(dir, "src", "uses-broken.ts"), "import { count } from \"./broken.ts\";\nexport const twice: number = count * 2;\n");
  writeFileSync(path.join(dir, "src", "wrong-use.ts"), "import { count } from \"./broken.ts\";\nexport const word: string = count;\n");
  return dir;
}

test("reports the type errors of the files it is given, and only theirs", () => {
  const dir = project();
  try {
    const broken = typecheckChanged({ cwd: dir, files: ["src/broken.ts"] });
    assert.equal(broken.errors, 1);
    assert.match(broken.report, /broken\.ts/u);

    // The file it imports is read for its types, not checked: its error is not this file's.
    const clean = typecheckChanged({ cwd: dir, files: ["src/uses-broken.ts"] });
    assert.deepEqual({ files: clean.files, projects: clean.projects, errors: clean.errors }, { files: 1, projects: 1, errors: 0 });

    // A changed file that misuses what it imports is caught.
    const wrong = typecheckChanged({ cwd: dir, files: ["src/wrong-use.ts"] });
    assert.equal(wrong.errors, 1);
    assert.match(wrong.report, /wrong-use\.ts/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
