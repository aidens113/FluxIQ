// A stored run read back after Core restarted (`./record.ts`): it tells nothing again, and answers `get`,
// `events` and `list` as it ended.
//
// **A run Core stopped under** (no result in its record) ended with the process. It ends now, waiting for a
// person with a resume handle, as an attempt Core restarted under does (`../result-of.ts`, `interrupted`): the
// person says whether it should go on, and carrying it on continues its act scope and task, so an act that may
// have landed is never pressed again blind. Where its record names the attempt it worked on (`attemptId`), the result
// names it too, so the resume carries that same attempt on, its acts and its recording included, never a new one.
//
// **One whose secret inputs were withheld from its record** waits the same way, with the same handle, and says the
// person must give its secret inputs again (`../secrets/secrets-needed.ts`). They are never kept, by design, so its
// resume takes them (`secretInputs`, `../target-of.ts`), checks them as a new run's inputs are checked, and carries the
// same task on in the same act scope as any other resume. A resume without them leaves it waiting, told the same
// words. A task never ends here without its result (t1130): such a run used to end `failed`. One that was already
// waiting when Core went down says so beside what it waits for, once however often it is read back.
//
// **Every ending that can be carried on names those inputs** (`secretInputsNeeded`, t1138), one whose budget ran out or
// that a person stopped included, since its resume needs them just the same: a client asks for exactly those. The
// `ended` event it tells again says what the result says, so a client that reads the run by its events is asked too.

import type { FluxNodeRunEvent, FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { FluxNodeRun } from "../fluxnode-run.ts";
import { FLUXNODE_SECRETS_NEEDED, fluxNodeSecretInputsNeeded } from "../secrets/index.ts";
import { FLUXNODE_INTERRUPTED } from "./interrupted-words.ts";
import type { FluxNodeRunRecord } from "./record.ts";

/** The most a wait's words may hold (the contract's `personText`). */
const MOST_WORDS = 4000;
/** An id as a result may name it (`../result-of.ts`). */
const ID = /^[A-Za-z0-9._:-]{1,128}$/u;

export function fluxNodeRunRestored(record: FluxNodeRunRecord, resumeHandle: string, now: () => number): FluxNodeRun {
  const run = new FluxNodeRun(record.runId, record.target, structuredClone(record.carried), record.eventsPath, now, [], { owner: record.owner, startedAt: record.startedAt, inputsWithheld: record.secretsWithheld });
  const result = asRead(record);
  // Noted before it is restored as ended, so the record written again keeps it.
  if (typeof record.attemptId === "string" && ID.test(record.attemptId)) run.attemptKept(record.attemptId);
  run.restore(record.events.map((event) => asTold(event, result)), result, record.budgetUsd, record.settings);
  run.segmentRunId = typeof record.segmentRunId === "string" ? record.segmentRunId : undefined;
  if (!record.result) run.end(interrupted(record, resumeHandle, now()));
  return run;
}

/** The kept result, asking for what its record withheld where the run can be carried on, in words where it waits for a person. */
function asRead(record: FluxNodeRunRecord): FluxNodeRunResult | undefined {
  const result = record.result === undefined ? undefined : asking(record, record.result);
  if (!record.secretsWithheld || result?.waitingFor === undefined || result.waitingFor.includes(FLUXNODE_SECRETS_NEEDED)) return result;
  if (result.waitingFor === FLUXNODE_INTERRUPTED) return { ...result, waitingFor: FLUXNODE_SECRETS_NEEDED };
  // Counted in the units the contract counts, and never cut inside a character.
  const before = result.waitingFor.slice(0, MOST_WORDS - FLUXNODE_SECRETS_NEEDED.length - 1).replace(/[\uD800-\uDBFF]$/u, "");
  return { ...result, waitingFor: `${before} ${FLUXNODE_SECRETS_NEEDED}` };
}

/** `result` naming the inputs its resume must give again, where its record withheld any and it can be carried on. */
function asking(record: FluxNodeRunRecord, result: FluxNodeRunResult): FluxNodeRunResult {
  const needed = record.secretsWithheld && result.resumeHandle !== undefined ? fluxNodeSecretInputsNeeded(record.carried.inputs) : undefined;
  return needed === undefined ? result : { ...result, secretInputsNeeded: needed };
}

/** An event as it is told again: the ending says what the run's result says now. */
function asTold(event: FluxNodeRunEvent, result: FluxNodeRunResult | undefined): FluxNodeRunEvent {
  return event.type === "ended" && result !== undefined ? { ...event, result } : event;
}

function interrupted(record: FluxNodeRunRecord, resumeHandle: string, at: number): FluxNodeRunResult {
  const { target } = record;
  const endedAt = Math.max(record.startedAt, at);
  return asking(record, {
    runId: record.runId, name: target.name, specHash: target.specHash, flowId: target.flowId, flowPath: target.flowPath,
    status: "waiting_for_person", resumeHandle, waitingFor: record.secretsWithheld ? FLUXNODE_SECRETS_NEEDED : FLUXNODE_INTERRUPTED, waitingReason: "person",
    verdict: { label: "unverified" }, path: "explored", cost: { calls: 0, tokens: 0, usd: 0 },
    timings: { startedAt: record.startedAt, endedAt, durationMs: endedAt - record.startedAt }, projectId: target.projectId,
    ...(typeof record.attemptId === "string" && ID.test(record.attemptId) ? { attemptId: record.attemptId } : {}),
    ...(record.carried.correlationId === undefined ? {} : { correlationId: record.carried.correlationId }),
    ...(record.settings === undefined ? {} : { settings: structuredClone(record.settings) })
  });
}
