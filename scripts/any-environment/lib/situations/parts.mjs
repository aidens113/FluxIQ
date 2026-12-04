// What situations share: a run made outside the harness's own rows, waits, and readers of what a
// run left in its folder.
//
// The harness's `run` holds every run to its task's oracle and to "explored once, then replayed".
// A run a situation means to end some other way (before a client is there, out of budget, stopped,
// with the engine ended under it) has no such row to pass. A situation makes that run here, as a
// program of its own, and says in rows of its own what the run must show.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** The simulated model has made the same decision on the same view this many times: it will not do better. */
const SAME_ON_ONE_VIEW = 3;
/** This many model calls in a row failed. */
const FAILED_IN_A_ROW = 3;

/**
 * Runs `task` once from a program process, in the folder `<stage>/<name>`, and answers
 * `{ outcome, acts, calls, events, alerts, folder }`: what `fluxiq.run` (or `fluxiq.resume`) answered,
 * the acts the client performed meanwhile, the run's model calls and events, and what the watch
 * said. No row is made and no oracle is asked.
 *
 * - `inputs`, `overrides`, `resume`: as the harness's own `run` takes them. `unanswered`: the program answers no question for a person; `answer`: it answers each as given; `context`: the run's context in place of the task's.
 * - `during({ program, folder, ended })`: runs beside the run. `ended` settles when the run's answer is in.
 *
 * A simulated model that cannot decide, or repeats itself, is stopped as the harness's own runs are.
 */
export async function plainRun(stage, task, name, { inputs, overrides, resume, unanswered, context, answer, during } = {}) {
  const folder = path.join(stage.directory, name);
  mkdirSync(folder, { recursive: true });
  await stage.engine.ask("run.folder", { folder });
  const actsBefore = stage.client.acts().length;
  const program = stage.startProgram();
  const alerts = [];
  let stopped = false;
  stage.hearModelCalls(({ call }) => {
    const alert = call.stuck
      ? `The simulated model could not decide: ${call.error}`
      : call.sameSoFar >= SAME_ON_ONE_VIEW
        ? `The same ${call.kind} answer${call.tool ? ` (${call.tool}${call.node ? ` ${call.node}` : ""})` : ""} has now come ${call.sameSoFar} times on the same view, with nothing new to read.`
        : call.failedInARow >= FAILED_IN_A_ROW
          ? `${call.failedInARow} model calls in a row failed: ${call.error}`
          : undefined;
    if (!alert) return;
    alerts.push(alert);
    if (stage.model !== "simulated" || stopped) return;
    stopped = true;
    program.ask("stop").catch((error) => alerts.push(`The run could not be stopped: ${error.message}`));
  });
  let outcome;
  try {
    await program.next("program.started");
    const asked = program.ask("run", { world: stage.world, task: task.name, inputs, folder, overrides, resume, unanswered, context, answer }, Infinity);
    const ended = asked.then(() => undefined, () => undefined);
    const beside = during?.({ program, folder, ended });
    try {
      outcome = await asked;
    } catch (error) {
      outcome = { status: "program_failed", error: { message: error instanceof Error ? error.message : String(error) } };
    }
    await beside;
  } finally {
    stage.hearModelCalls(undefined);
    await program.stop();
    if (stage.engine.running()) await stage.engine.ask("run.folder", {});
  }
  return { outcome, acts: stage.client.acts().slice(actsBefore), calls: callsIn(folder), events: eventsIn(folder), alerts, folder };
}

/**
 * Runs several tasks at once, each from a program process of its own, on one engine and one client.
 * `jobs` is `[{ name, task, inputs }]`. The engine's account of model calls and steps is one folder
 * (`<stage>/<name>`), since the engine keeps one; each program's events are in `<that>/<job name>/`.
 * Answers `{ runs: [{ name, outcome, events }], acts, calls, alerts, folder }`.
 */
export async function runTogether(stage, name, jobs) {
  const folder = path.join(stage.directory, name);
  mkdirSync(folder, { recursive: true });
  await stage.engine.ask("run.folder", { folder });
  const actsBefore = stage.client.acts().length;
  const programs = jobs.map(() => stage.startProgram());
  const alerts = [];
  let stopped = false;
  stage.hearModelCalls(({ call }) => {
    const alert = call.stuck ? `The simulated model could not decide: ${call.error}` : call.sameSoFar >= SAME_ON_ONE_VIEW ? `The same ${call.kind} answer has now come ${call.sameSoFar} times on the same view.` : undefined;
    if (!alert) return;
    alerts.push(alert);
    if (stage.model !== "simulated" || stopped) return;
    stopped = true;
    for (const program of programs) program.ask("stop").catch((error) => alerts.push(`The run could not be stopped: ${error.message}`));
  });
  try {
    await Promise.all(programs.map((program) => program.next("program.started")));
    const runs = await Promise.all(jobs.map(async (job, index) => {
      const own = path.join(folder, job.name);
      mkdirSync(own, { recursive: true });
      let outcome;
      try {
        outcome = await programs[index].ask("run", { world: stage.world, task: job.task.name, inputs: job.inputs, folder: own }, Infinity);
      } catch (error) {
        outcome = { status: "program_failed", error: { message: error instanceof Error ? error.message : String(error) } };
      }
      return { name: job.name, outcome, events: eventsIn(own) };
    }));
    return { runs, acts: stage.client.acts().slice(actsBefore), calls: callsIn(folder), alerts, folder };
  } finally {
    stage.hearModelCalls(undefined);
    await Promise.all(programs.map((program) => program.stop()));
    if (stage.engine.running()) await stage.engine.ask("run.folder", {});
  }
}

/** Asks a new program process one question (`runs`, say) and ends it. */
export async function askProgram(stage, op, payload = {}) {
  const program = stage.startProgram();
  try {
    await program.next("program.started");
    return await program.ask(op, payload);
  } finally {
    await program.stop();
  }
}

function linesOf(file) {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

/** The model calls written in a run's folder, oldest first: `{ n, kind, does, tool, node, callId, error, ... }`. */
export function callsIn(folder) {
  return linesOf(path.join(folder, "calls.jsonl"));
}

/** Every event the program saw of a run, oldest first. */
export function eventsIn(folder) {
  return linesOf(path.join(folder, "events.jsonl"));
}

/** The whole request of each simulated model call in a run's folder, oldest first: `{ n, request }`. */
export function requestsIn(folder) {
  return callsIn(folder).flatMap((call) => {
    const file = path.join(folder, "model", `${String(call.n).padStart(4, "0")}-${call.kind}`, "request.json");
    return existsSync(file) ? [{ n: call.n, request: JSON.parse(readFileSync(file, "utf8")) }] : [];
  });
}

/** Everything a run's answer tells the developer in words, joined: the error, what it waits for, why it ended. */
export function said(outcome) {
  return [outcome?.error?.code, outcome?.error?.message, outcome?.waitingReason, outcome?.waitingFor, outcome?.endingCode, outcome?.endingCause, outcome?.offline?.note].filter(Boolean).join(" | ");
}

/** One line for `say`: how a run ended and what it said. */
export function endedLine(run) {
  const words = said(run.outcome);
  return `ended "${run.outcome.status}"${run.outcome.path ? `, ${run.outcome.path}` : ""}, ${run.calls.length} model call(s), ${run.acts.length} act(s)${run.outcome.resumeHandle ? ", with a handle to carry it on" : ""}${words ? `: ${words}` : ""}`;
}

/** Waits until `holds()` answers true, asking again every 20 ms, and says what it waited for when it never does. */
export async function until(what, holds, withinMs = 120_000) {
  const end = Date.now() + withinMs;
  for (;;) {
    if (await holds()) return;
    if (Date.now() > end) throw new Error(`Waited ${withinMs} ms for ${what}, and it did not happen.`);
    await delay(20);
  }
}

/**
 * What happens beside a run must never end the run's own account. This wraps `what` so a failure in
 * it is said and kept in `troubles`, for a row of its own.
 */
export function beside(troubles, say, what) {
  return async (given) => {
    try {
      await what(given);
    } catch (error) {
      troubles.push(error instanceof Error ? error.message : String(error));
      say(`beside the run: ${troubles.at(-1)}`);
    }
  };
}

/** The oracle's verdict as a row needs it. An oracle that throws has not said yes. */
export function verdict(task, seen) {
  try {
    const answered = task.oracle(seen);
    const reasons = Array.isArray(answered?.reasons) ? answered.reasons.map(String) : [];
    if (answered?.ok === true && reasons.length === 0) return { ok: true, reasons: [] };
    return { ok: false, reasons: reasons.length > 0 ? reasons : ["The oracle said no and gave no reason."] };
  } catch (error) {
    return { ok: false, reasons: [`The oracle itself failed: ${error instanceof Error ? error.message : String(error)}`] };
  }
}
