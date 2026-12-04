// The harness's command line. See README.md beside this file.
//
//   node scripts/any-environment/run.mjs --world hub                       every task of one world
//   node scripts/any-environment/run.mjs --world hub --task set-two        one task
//   node scripts/any-environment/run.mjs --situation engine-restart-between-runs
//   node scripts/any-environment/run.mjs --all                             every world, then every situation
//   node scripts/any-environment/run.mjs --list                            the worlds, tasks and situations there are
//
//   --model simulated|live   who answers the model's requests (simulated)
//   --runs <n>               how many times each task runs, one after another (4)
//   --out <folder>           where the run folders go (runs/<time> beside this file)
//   --watch                  print one line for each model call (always on for a live run)
//   --i-am-watching          a live run starts only with this
//   --llm-model <id>         the live model (claude-sonnet-5-5)
//   --dry-run                with --model live: start the engine and the client, make no run and no model call,
//                            and search everything written, printed and started for the key
//
// The exit code is 0 when every row passed or is marked pending, 1 when a row failed, 2 when the
// command was refused.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { HARNESS_ROOT, PackagesNotBuiltError, linkBuiltPackages, useBuiltPackages } from "./lib/built-packages.mjs";
import { LIVE_DEFAULT_MODEL, keyPlaces, liveRefusal } from "./lib/live-guard.mjs";
import { openStage } from "./lib/stage.mjs";
import { fails, runLines, tableLines } from "./lib/table.mjs";
import { runOnce, runTask } from "./lib/task-run.mjs";
import { loadSituation, loadTask, loadTasks, situationNames, worldNames } from "./lib/worlds.mjs";

const printed = [];
function print(line = "") {
  printed.push(line);
  console.log(line);
}

/** Ends the command as refused: the reason in plain words, and exit code 2. */
function refuse(reason) {
  print(reason);
  process.exit(2);
}

const { values: flags } = parseArgs({
  options: {
    world: { type: "string" },
    task: { type: "string" },
    situation: { type: "string" },
    all: { type: "boolean", default: false },
    list: { type: "boolean", default: false },
    model: { type: "string", default: "simulated" },
    runs: { type: "string", default: "4" },
    out: { type: "string" },
    watch: { type: "boolean", default: false },
    "i-am-watching": { type: "boolean", default: false },
    "llm-model": { type: "string" },
    "dry-run": { type: "boolean", default: false }
  }
});

/** Runs `check`, and refuses the command in its words when the packages are not built. */
async function builtOrRefuse(check) {
  try {
    await check();
  } catch (error) {
    if (error instanceof PackagesNotBuiltError) refuse(error.message);
    throw error;
  }
}

// The worlds import the packages by name, so the packages are linked before any world is read.
await builtOrRefuse(linkBuiltPackages);

if (flags.list) {
  for (const world of worldNames()) print(`world ${world}: ${(await loadTasks(world)).map((task) => `${task.name}${task.pendingOn ? " (pending)" : ""}`).join(", ")}`);
  for (const name of situationNames()) print(`situation ${name}: ${(await loadSituation(name)).about}`);
  process.exit(0);
}

const live = flags.model === "live";
const runs = Number(flags.runs);
if (flags.model !== "simulated" && !live) refuse(`--model is "simulated" or "live", not "${flags.model}".`);
if (!Number.isInteger(runs) || runs < 1) refuse(`--runs is a whole number from 1, not "${flags.runs}".`);
if (!flags.all && !flags.world && !flags.situation) refuse("Say what to run: --world <name> (with --task <name> for one task), --situation <name>, or --all. --list shows what there is.");
if (flags["dry-run"] && !live) refuse("--dry-run goes with --model live: it shows that a live run would start and that the key goes nowhere, and makes no model call.");
if (live) {
  const refusal = liveRefusal({ watching: flags["i-am-watching"], environment: process.env });
  if (refusal) refuse(refusal);
}

// Anything that runs is first checked to be built from the source beside it.
await builtOrRefuse(useBuiltPackages);

const out = path.resolve(flags.out ?? path.join(HARNESS_ROOT, "runs", new Date().toISOString().replace(/[:.]/gu, "-")));
mkdirSync(out, { recursive: true });
const watch = live || flags.watch ? print : undefined;
const overrides = live ? { model: flags["llm-model"] ?? LIVE_DEFAULT_MODEL } : undefined;
const rows = [];
const stages = [];

function report(row) {
  for (const line of runLines(row)) print(line);
  print();
}

/** Opens a stage, lets `play` use it, and closes it whatever happened. A failure that is not a run's becomes a row. */
async function onStage(name, world, about, play) {
  let stage;
  try {
    stage = await openStage({ world, model: flags.model, directory: path.join(out, name), say: (line) => print(`  [${name}] ${line}`) });
    stages.push(stage);
    await play(stage);
  } catch (error) {
    if (error instanceof PackagesNotBuiltError) refuse(error.message);
    const row = { ...about, ok: false, reasons: [`The harness could not go on: ${error instanceof Error ? error.stack ?? error.message : String(error)}`] };
    rows.push(row);
    report(row);
  } finally {
    await stage?.close();
  }
}

async function playTask(world, task) {
  print(`== ${world} / ${task.name}: ${task.node.spec.goal}`);
  // A live run of a task known not to end well spends money to learn nothing new.
  const whyNotLive = task.notLive ?? (task.pendingOn && !flags.task ? `It is pending on ${task.pendingOn.task}. Name it with --task to run it live anyway.` : undefined);
  if (live && whyNotLive) {
    const row = { world, task: task.name, run: "-", ok: false, notRun: whyNotLive, reasons: [] };
    rows.push(row);
    report(row);
    return;
  }
  await onStage(`${world}.${task.name}`, world, { world, task: task.name, run: "-", ...(task.pendingOn ? { pendingOn: task.pendingOn } : {}) }, async (stage) => {
    await stage.start();
    rows.push(...await runTask(stage, task, { runs, watch, report, overrides }));
  });
}

async function playSituation(name) {
  const situation = await loadSituation(name);
  const world = flags.world ?? situation.world;
  const task = await loadTask(world, flags.task ?? situation.task);
  print(`== situation ${name} on ${world} / ${task.name}: ${situation.about}`);
  await onStage(`situation.${name}`, world, { situation: name, world, task: task.name, run: "-" }, async (stage) => {
    const keep = (row) => {
      const kept = { ...row, situation: name };
      rows.push(kept);
      report(kept);
      return kept;
    };
    await situation.play({
      stage,
      task,
      /** Runs the task once as its run number `run` and keeps the row. `options` are `runOnce`'s, and `pendingOn: { task, why }` marks the row as waiting on other work. */
      run: async (run, { pendingOn, ...options } = {}) => keep({ ...await runOnce(stage, task, run, { watch, ...options, ...(overrides ? { overrides: { ...overrides, ...options.overrides } } : {}) }), ...(pendingOn ? { pendingOn } : {}) }),
      /** Keeps a row of the situation's own: a word for it, whether it holds, and why not. `pendingOn: { task, why }` marks it as waiting on other work. */
      row: (label, ok, reasons = [], pendingOn) => keep({ world, task: task.name, run: label, ok, reasons: ok ? [] : reasons, ...(pendingOn ? { pendingOn } : {}) }),
      say: (line) => print(`  [${name}] ${line}`)
    });
  });
}

if (flags["dry-run"]) {
  const world = flags.world ?? worldNames()[0];
  print(`Dry run of a live start on the world "${world}": the engine and the client start, no run is made and no model is called.`);
  await onStage(`dry-run.${world}`, world, { world, run: "dry-run" }, async (stage) => {
    await stage.start();
    print("  The engine took the live host module and the client was approved.");
  });
} else if (flags.situation) {
  await playSituation(flags.situation);
} else {
  for (const world of flags.all ? worldNames() : [flags.world]) {
    const tasks = flags.task ? [await loadTask(world, flags.task)] : await loadTasks(world);
    for (const task of tasks) await playTask(world, task);
  }
  if (flags.all) {
    for (const name of situationNames()) await playSituation(name);
  }
}

if (rows.length > 0) {
  for (const line of tableLines(rows)) print(line);
}
writeFileSync(path.join(out, "rows.json"), `${JSON.stringify(rows.map(({ outcome, ...row }) => row), null, 2)}\n`);
writeFileSync(path.join(out, "output.txt"), `${printed.join("\n")}\n`);
print(`Folder: ${out}`);

let leaked = false;
if (live) {
  const places = keyPlaces({ environment: process.env, directory: out, printed, commandLines: [process.argv.join(" "), ...stages.flatMap((stage) => stage.commandLines())] });
  leaked = places.length > 0;
  print(leaked ? `THE MODEL KEY WAS FOUND IN: ${places.join("; ")}. Treat the key as exposed.` : "The model key is in no file of the folder, in nothing printed and on no command line of a process started.");
}
process.exit(leaked || rows.some(fails) ? 1 : 0);
