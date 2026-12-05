import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Typechecks only the TypeScript files a branch changed: the targeted check that runs before a merge
// (user, 2026-11-19: "max 2 typechecks per day, and extremely targeted ones the rest of the time";
// 2026-12-04: "MAKE THEM SMALLER OT ONLY ENCOMPASS CHANGED CODE"). A whole package's typecheck belongs
// to the twice-a-day sweep, never to one change.
//
//   node scripts/typecheck-changed.mjs [--cwd <tree>] [--base <ref>] [-- <file> ...]
//
// The changed files are those that differ from the merge base with `dev` (or `--base`), committed or
// not, plus untracked ones; or the files named after `--`. Each is checked under the nearest
// tsconfig.json's compiler options, and only its own syntax and type errors are reported: the files it
// imports are read for their types, not checked. A change that breaks a file it did not touch is the
// sweep's to find, and the tests beside the change are the merge's.

const TS_FILE = /\.(?:ts|tsx|mts|cts)$/u;

/** Every changed TypeScript source file under `cwd`, as absolute paths. */
function changedFiles(cwd, base) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).split(/\r?\n/u).filter(Boolean);
  const top = git("rev-parse", "--show-toplevel")[0];
  const from = base ?? git("merge-base", "HEAD", "dev")[0];
  const names = [...git("diff", "--name-only", "--diff-filter=ACMR", from), ...git("ls-files", "--others", "--exclude-standard")];
  return [...new Set(names)]
    .filter((name) => TS_FILE.test(name) && !name.endsWith(".d.ts") && !/(^|\/)(node_modules|dist)\//u.test(name))
    .map((name) => path.resolve(top, name))
    .filter((file) => existsSync(file));
}

/** The directory of the nearest tsconfig.json above `file`, stopping at `root`. */
function projectOf(file, root) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, "tsconfig.json"))) return dir;
    if (dir === root || path.dirname(dir) === dir) return undefined;
  }
}

/**
 * Checks `files` (or the branch's changed files) and resolves to
 * `{ files, projects, errors, report }`; `report` is the printable diagnostics.
 */
export function typecheckChanged({ cwd = process.cwd(), base, files } = {}) {
  const root = path.resolve(cwd);
  const chosen = (files?.length ? files.map((file) => path.resolve(root, file)) : changedFiles(root, base)).filter((file) => TS_FILE.test(file) && !file.endsWith(".d.ts"));
  const byProject = new Map();
  for (const file of chosen) {
    const project = projectOf(file, root);
    if (project === undefined) continue;
    byProject.set(project, [...(byProject.get(project) ?? []), file]);
  }
  let errors = 0;
  const report = [];
  for (const [project, roots] of byProject) {
    const ts = createRequire(path.join(project, "package.json"))("typescript");
    const config = ts.readConfigFile(path.join(project, "tsconfig.json"), (name) => readFileSync(name, "utf8"));
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, project);
    const options = { ...parsed.options, noEmit: true, incremental: false, composite: false, declaration: false, declarationMap: false, tsBuildInfoFile: undefined };
    const program = ts.createProgram({ rootNames: roots, options });
    const host = { getCanonicalFileName: (name) => name, getCurrentDirectory: () => project, getNewLine: () => "\n" };
    for (const file of roots) {
      const source = program.getSourceFile(file);
      if (!source) continue;
      const found = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
      errors += found.length;
      if (found.length) report.push(ts.formatDiagnostics(found, host));
    }
  }
  return { files: chosen.length, projects: byProject.size, errors, report: report.join("") };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const split = args.indexOf("--");
  const flags = split === -1 ? args : args.slice(0, split);
  const value = (name) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined);
  const started = Date.now();
  const result = typecheckChanged({ cwd: value("--cwd"), base: value("--base"), files: split === -1 ? undefined : args.slice(split + 1) });
  process.stdout.write(result.report);
  console.log(`typecheck-changed: ${result.files} file(s) in ${result.projects} project(s), ${result.errors} error(s), ${((Date.now() - started) / 1000).toFixed(1)} s`);
  process.exitCode = result.errors > 0 ? 1 : 0;
}
