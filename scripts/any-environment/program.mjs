// A program: what a developer writes with `@fluxiq/sdk`. It connects with `FluxIQ.connect()` and
// runs one task's FluxNode with `fluxiq.run`, in a process of its own.
//
// The harness starts one of these for each run, with the engine's address in `FLUXIQ_ENDPOINT` and a
// config folder of its own in `FLUXIQ_CONFIG_DIR`, and asks it over the channel it was started with:
//
//   run   { world, task, inputs, folder, overrides?, resume? }   runs the task's FluxNode and answers what came back
//   stop  {}                                                     stops the run now going, as a person pressing Stop does
//   runs  {}                                                     the runs the engine keeps, newest first (`fluxiq.listRuns()`), each as `fluxiq.getRun` answers it
//
// `resume` is `{ handle, addBudgetUsd?, secretInputs? }` and goes on with a run that ended waiting.
// Every event of the run is appended to `events.jsonl` in the run's folder. A question for a person
// is answered by the task's own `answerPerson`, when it has one. A task's `context` is given to
// `fluxiq.run` as the run's context.

import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { FluxIQ } from "@fluxiq/sdk";
import { answerControl, tell } from "./lib/control.mjs";
import { loadTask } from "./lib/worlds.mjs";

const fluxiq = await FluxIQ.connect();
let going;

answerControl({
  run: async ({ world, task: name, inputs, folder, overrides, resume }) => {
    const task = await loadTask(world, name);
    mkdirSync(folder, { recursive: true });
    const stopper = new AbortController();
    going = stopper;
    const options = {
      signal: stopper.signal,
      onEvent: (event) => appendFileSync(path.join(folder, "events.jsonl"), `${JSON.stringify(event)}\n`),
      ...(task.answerPerson ? { onPersonNeeded: (event) => task.answerPerson({ event, inputs }) } : {})
    };
    const started = Date.now();
    try {
      const outcome = resume
        ? await fluxiq.resume(task.node, resume.handle, { ...options, ...(resume.addBudgetUsd === undefined ? {} : { addBudgetUsd: resume.addBudgetUsd }), ...(resume.secretInputs ? { secretInputs: resume.secretInputs } : {}) })
        : await fluxiq.run(task.node, inputs, { ...options, ...(overrides ? { overrides } : {}), ...(task.context ? { context: task.context } : {}) });
      return { ...outcome, ms: Date.now() - started };
    } catch (error) {
      // A run the engine refuses, or cannot be reached for, is an answer too: the row says what it was.
      return { status: "refused", ms: Date.now() - started, error: { name: error?.name, code: error?.code, message: error instanceof Error ? error.message : String(error) } };
    } finally {
      going = undefined;
    }
  },
  stop: () => {
    going?.abort();
    return going !== undefined;
  },
  runs: async () => Promise.all((await fluxiq.listRuns()).runs.map((run) => fluxiq.getRun(run.runId)))
}, () => process.exit(0));

tell("program.started");
