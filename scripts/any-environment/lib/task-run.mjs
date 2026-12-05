// Runs a task's FluxNode once, from a program process, and makes the run's row.
//
// A row says how the run ended (status, path), what it cost (model calls by kind, dollars, time),
// which acts the client performed, the oracle's verdict with its reasons, and whether the run was
// what the harness expects of it:
//
// - run 1 of a task explores, and ends `achieved`;
// - every later run is `replayed` with no model call at all, on the world as the run before left it;
// - the oracle says the world is right, from the client's act log and the world's state only.
//
// A situation may expect something else of a run and says so in `expect`.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cacheLine, cacheMisses } from "./cache-account.mjs";
import { inputsOf } from "./worlds.mjs";

/** The watch speaks up when the model has made the same decision on the same view this many times. */
const SAME_ON_ONE_VIEW = 3;
/** The watch speaks up when this many model calls in a row failed. */
const FAILED_IN_A_ROW = 3;

/**
 * Runs `task` once on `stage` as its run number `run` (from 1) and answers the row.
 *
 * - `folder`: the run's folder; `<stage>/run-<n>` when absent.
 * - `inputs`: the run's inputs; the task's own for that run when absent.
 * - `expect`: `{ status, path, calls }` in place of what the harness expects; a member set to `undefined` is not looked at.
 * - `overrides`: the run's options and overrides, as `fluxiq.run` takes them.
 * - `resume`: `{ handle, addBudgetUsd?, secretInputs? }` to go on with a run that ended waiting.
 * - `context`, `answer`: the run's context, and how the program answers a question for a person (`"done"`, `"declined"`), in place of the task's own.
 * - `during({ program, calls })`: runs beside the run, for a situation that acts while it goes.
 * - `label`: a word for the row in place of the run's number.
 * - `watch(line)`: hears one line for each model call, and the alerts.
 */
export async function runOnce(stage, task, run, options = {}) {
  const folder = options.folder ?? path.join(stage.directory, `run-${run}`);
  mkdirSync(folder, { recursive: true });
  const inputs = options.inputs ?? inputsOf(task, run);
  const expect = { status: "achieved", path: run === 1 ? "explored" : "replayed", calls: run === 1 ? undefined : 0, ...options.expect };
  const notes = [];
  const alerts = [];
  await stage.engine.ask("run.folder", { folder });
  const before = stage.client.running() ? await stage.client.state() : undefined;
  const actsBefore = stage.client.acts().length;

  const program = stage.startProgram();
  let stopped = false;
  stage.hearModelCalls(({ call }) => {
    options.watch?.(`  model call ${call.n}: ${call.kind}${call.tool ?? call.does ? ` ${call.tool ?? call.does}` : ""}${call.node ? ` ${call.node}` : ""}${call.error ? ` FAILED: ${call.error}` : ""}${call.cache ? `  cache read ${call.cache.read ?? "?"}, wrote ${call.cache.written ?? "?"}` : ""}  $${(call.costSoFarUsd ?? 0).toFixed(4)} so far`);
    const alert = alertOf(call);
    if (!alert) return;
    options.watch?.(`  ALERT: ${alert}`);
    alerts.push(alert);
    // A simulated model that repeats itself or cannot decide will not start doing better. A live one is the watcher's to judge.
    if (stage.model !== "simulated" || stopped) return;
    stopped = true;
    program.ask("stop").catch((error) => notes.push(`The run could not be stopped: ${error.message}`));
  });

  let outcome;
  try {
    await program.next("program.started");
    const beside = options.during?.({ program, folder });
    outcome = await program.ask("run", { world: stage.world, task: task.name, inputs, folder, overrides: options.overrides, resume: options.resume, context: options.context, answer: options.answer }, Infinity);
    await beside;
  } catch (error) {
    outcome = { status: "program_failed", error: { message: error instanceof Error ? error.message : String(error) } };
  } finally {
    stage.hearModelCalls(undefined);
    await program.stop();
  }
  await stage.engine.ask("run.folder", {});

  const after = stage.client.running() ? await stage.client.state() : undefined;
  const acts = stage.client.acts().slice(actsBefore);
  const calls = callsOf(folder);
  const reasons = [];
  if (expect.status !== undefined && outcome.status !== expect.status) reasons.push(`The run ended "${outcome.status}", not "${expect.status}"${ending(outcome)}.`);
  if (expect.path !== undefined && outcome.path !== expect.path) reasons.push(`The run was "${outcome.path ?? "none"}", not "${expect.path}"${outcome.offline?.note ? ` (${outcome.offline.note})` : ""}.`);
  if (expect.calls !== undefined && calls.total !== expect.calls) reasons.push(`The run made ${calls.total} model call(s) (${byKind(calls)}), not ${expect.calls}.`);
  if (outcome.cost && outcome.cost.calls !== calls.answered) notes.push(`The run's own count of model calls is ${outcome.cost.calls}; the harness counted ${calls.answered} answered.`);
  // A decision that read back nothing its predecessor wrote paid for the whole prompt again. Reported, never acted on:
  // caching is Core's, and a cache lapses after minutes, so a run that waited on a person may miss it honestly.
  notes.push(...calls.cacheMisses);
  const oracle = verdictOf(task, { before, after, acts, result: outcome, inputs });
  reasons.push(...oracle.reasons.map((reason) => `Oracle: ${reason}`));
  // What the watch saw fails a simulated run, whose model will not do better. On a live run it is for the watcher to weigh.
  (stage.model === "simulated" ? reasons : notes).push(...alerts);

  const row = {
    world: stage.world,
    task: task.name,
    run: options.label ?? String(run),
    ok: reasons.length === 0,
    status: outcome.status,
    path: outcome.path ?? null,
    verdict: outcome.verdict ?? null,
    calls,
    costUsd: outcome.cost?.usd ?? null,
    ms: outcome.ms ?? null,
    oracle,
    acts: acts.map((act) => `${act.action}(${Object.entries({ ...act.refs, ...act.params }).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join(", ")})${act.status === "succeeded" ? "" : ` ${act.status}`}`),
    reasons,
    notes,
    ...(task.pendingOn ? { pendingOn: task.pendingOn } : {}),
    folder
  };
  writeFileSync(path.join(folder, "row.json"), `${JSON.stringify({ ...row, inputs: shown(task, inputs), outcome, before, after, actLog: acts }, null, 2)}\n`);
  return { ...row, outcome };
}

/** What the watch has to say about one model call, when it has anything. */
function alertOf(call) {
  if (call.stuck) return `The simulated model could not decide: ${call.error}`;
  if (call.sameSoFar >= SAME_ON_ONE_VIEW) return `The same ${call.kind} answer${call.tool ? ` (${call.tool}${call.node ? ` ${call.node}` : ""})` : ""} has now come ${call.sameSoFar} times on the same view, with nothing new to read.`;
  if (call.failedInARow >= FAILED_IN_A_ROW) return `${call.failedInARow} model calls in a row failed: ${call.error}`;
  return undefined;
}

/**
 * The run's model calls, read from the engine's account of them in the run's folder: how many of each kind, and what
 * each read from the prompt cache and wrote to it where its provider said (`cache`, `n: read/written`; `./cache-account.mjs`).
 */
function callsOf(folder) {
  const file = path.join(folder, "calls.jsonl");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const kinds = {};
  for (const call of lines) kinds[call.kind] = (kinds[call.kind] ?? 0) + 1;
  const cache = cacheLine(lines);
  return { total: lines.length, answered: lines.filter((call) => call.error === undefined).length, failed: lines.filter((call) => call.error !== undefined).length, kinds, ...(cache ? { cache } : {}), cacheMisses: cacheMisses(lines) };
}

function byKind(calls) {
  return Object.entries(calls.kinds).map(([kind, count]) => `${count} ${kind}`).join(", ") || "none";
}

function ending(outcome) {
  const why = outcome.error?.message ?? outcome.endingCause ?? outcome.endingCode;
  return why ? `: ${why}` : "";
}

/** The oracle's verdict. An oracle that throws has not said yes. */
function verdictOf(task, seen) {
  try {
    const verdict = task.oracle(seen);
    const reasons = Array.isArray(verdict?.reasons) ? verdict.reasons.map(String) : [];
    if (verdict?.ok === true && reasons.length === 0) return { ok: true, reasons: [] };
    return { ok: false, reasons: reasons.length > 0 ? reasons : ["The oracle said no and gave no reason."] };
  } catch (error) {
    return { ok: false, reasons: [`The oracle itself failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`] };
  }
}

/** The inputs as a file may hold them: a secret input is not written. */
function shown(task, inputs) {
  const declared = task.node.spec.inputs?.properties ?? {};
  return Object.fromEntries(Object.entries(inputs ?? {}).map(([name, value]) => [name, declared[name]?.format === "secret" ? "[withheld]" : value]));
}

/** Runs a task `runs` times, one after another, on the world as each run leaves it. */
export async function runTask(stage, task, { runs, watch, report, overrides }) {
  const rows = [];
  for (let run = 1; run <= runs; run += 1) {
    const row = await runOnce(stage, task, run, { watch, overrides });
    report?.(row);
    rows.push(row);
    // When a live Run 1 fails to explore a Flow, later runs would only re-explore from scratch and burn credits.
    if (stage.model === "live" && run === 1 && row.status !== "achieved") {
      if (run < runs) watch?.(`  stopping live task: run 1 ended "${row.status}" (not "achieved"), skipping remaining ${runs - run} run(s).`);
      break;
    }
  }
  return rows;
}
