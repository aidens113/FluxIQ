import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

// A package's `test` script: `node ../../scripts/vitest-groups.mjs --groups=a,b [vitest args]`.
// It runs `vitest run` once per group, one after another, with `FLUXIQ_TEST_GROUP`
// naming the group, and forwards any further arguments (a path, `-t`) to every
// run. Every group runs even when an earlier one fails, so a sweep reports all of
// them, and the exit code is non-zero when any failed. The package's vitest config
// decides what a group contains (`packages/fluxiq/tests/test-groups.ts`). Each run also gets
// `FLUXIQ_TEST_GROUPS`, every group this command runs, so the config can refuse a run that
// selects files of a group nobody is running (`refuse-uncovered-test-groups.ts`).
//
// Why groups run in turn rather than side by side: a real-SQLite test starved by a
// full-concurrency run times out (docs/architecture/code-structure.md, Test groups).
//
// Each group's whole output also goes to a file under the package's git-ignored
// `test-results/vitest-groups/`. A group that passes has its file deleted; a group that
// fails keeps it, and the `failed:` line names it. A caller that keeps only that line of
// the log (a sweep script's filter) still learns where every failure's full message is
// (t1143: a filtered sweep log once kept a failing test's name and lost why it failed).

/** Runs each group in order; resolves to the exit code the script should end with. */
export async function runVitestGroups({
  groups,
  args = [],
  cwd = process.cwd(),
  env = process.env,
  run = runVitest,
  log = console.log,
  discard = (file) => rm(file, { force: true }),
  stamp = runStamp()
}) {
  if (groups.length === 0) throw new Error("vitest-groups: name at least one group with --groups=<name>[,<name>]");
  const failed = [];
  for (const group of groups) {
    log(`\n[vitest-groups] ${group}: vitest run ${args.join(" ")}`.trimEnd());
    const output = path.join(cwd, "test-results", "vitest-groups", `${group}-${stamp}.log`);
    const code = await run({ args: ["run", "--passWithNoTests", ...args], cwd, env: { ...env, FLUXIQ_TEST_GROUP: group, FLUXIQ_TEST_GROUPS: groups.join(",") }, output });
    if (code === 0) await discard(output);
    else failed.push(`${group} (exit ${code}, whole output in ${output})`);
  }
  log(failed.length === 0 ? `[vitest-groups] all groups passed: ${groups.join(", ")}` : `[vitest-groups] failed: ${failed.join(", ")}`);
  return failed.length === 0 ? 0 : 1;
}

/** Splits `--groups=a,b` out of the command line; everything else is vitest's. */
export function parseVitestGroupsArgs(argv) {
  const groups = [];
  const args = [];
  for (const arg of argv) {
    if (arg.startsWith("--groups=")) groups.push(...arg.slice("--groups=".length).split(",").filter(Boolean));
    else if (arg !== "--") args.push(arg);
  }
  return { groups, args };
}

/**
 * Removes terminal colour codes from a stream of text cut at arbitrary points. A code
 * cut in two by a chunk boundary is held back and finished by the next chunk.
 */
export function colourStripper() {
  let held = "";
  return (text) => {
    const joined = held + text;
    const cut = joined.match(/\u001b(?:\[[0-9;?]*)?$/u);
    held = cut ? cut[0] : "";
    const complete = cut ? joined.slice(0, cut.index) : joined;
    return complete.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/gu, "");
  };
}

function runStamp() {
  return `${new Date().toISOString().replace(/[:.]/gu, "-")}-${process.pid}`;
}

async function runVitest({ args, cwd, env, output }) {
  const cli = path.join(path.dirname(createRequire(path.join(cwd, "package.json")).resolve("vitest/package.json")), "vitest.mjs");
  await mkdir(path.dirname(output), { recursive: true });
  const file = createWriteStream(output);
  // The console is a pipe now; a person at a terminal still gets vitest's colours, and the file gets none.
  const colour = process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined ? { FORCE_COLOR: "1" } : {};
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: { ...env, ...colour }, stdio: ["inherit", "pipe", "pipe"] });
    for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      const strip = colourStripper();
      from.setEncoding("utf8");
      from.on("data", (text) => {
        to.write(text);
        file.write(strip(text));
      });
    }
    child.on("error", (error) => file.end(() => reject(error)));
    child.on("close", (code, signal) => file.end(() => resolve(code ?? (signal ? 1 : 0))));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await runVitestGroups(parseVitestGroupsArgs(process.argv.slice(2)));
}
