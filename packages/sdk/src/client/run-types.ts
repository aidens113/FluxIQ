// What a program passes to a run and what it gets back.

import type { JsonObject } from "@fluxiq/contracts/core";
import type { FluxNodeOptions, FluxNodeRunContext, FluxNodeRunEvent, FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import type { UnreachableNotice } from "./unreachable-notice.ts";
import type { AnyFluxNode, FluxNodeOverridesInput } from "../define/index.ts";

/** The `person_needed` event: only a person can go on. */
export type PersonNeeded = Extract<FluxNodeRunEvent, { type: "person_needed" }>;

/** How a program answers a person-only moment: the person did it, or will not. */
export type PersonAnswer = "done" | "declined" | { outcome: "done" | "declined"; note?: string };

/** A transform the program registered under a callback name (plan, D2). */
export type TransformFunction = (records: JsonObject[]) => JsonObject[] | Promise<JsonObject[]>;

/**
 * - `signal`: aborting it stops the run, which then ends `stopped` with what it has;
 * - `overrides`: any run-settable behaviour setting in the registry, written in one nested object — both
 *   `options`-carrier settings (`retries`, `judge`, `budgetUsd`, `budgetCeilingUsd`, `model`, `mode`, `timeoutMs`,
 *   `humanness`, `recordings`, `offlineEngine`; `retries` stays at least 3) and `overrides`-carrier settings
 *   (`prompts`, `judgeCriteria`, `tools`, `models`, `deadlines`, `retryWaits`, `pace`). The SDK splits them by
 *   each setting's `carrier` and refuses access-only settings before any request. Not offered on a resume;
 * - `onPersonNeeded`: answers a person-only moment; without it the run ends `waiting_for_person`
 *   with a resume handle;
 * - `onEvent`: sees every event, for progress;
 * - `onUnreachable`: told on every wait while the server cannot be reached since the last event (how long, and when the
 *   next try is), so a program can decide to stop: it reads on after the last event when the server returns, and aborting
 *   `signal` ends the wait;
 * - `transforms`: the SDK transforms the engine may ask for, by callback name;
 * - `context`: where and for whom the run happens (`FluxNodeRunContext`: home project, an existing Flow, task identity,
 *   thread, the client session, ...); the connection's settings still go as its `clientSettings`. Not offered on a
 *   resume, which keeps the first run's;
 * - `correlationId`, `idempotencyKey`: passed through (plan, D3).
 */
export type RunOptions = {
  signal?: AbortSignal;
  overrides?: FluxNodeOptions & FluxNodeOverridesInput;
  onPersonNeeded?: (event: PersonNeeded) => PersonAnswer | Promise<PersonAnswer>;
  onEvent?: (event: FluxNodeRunEvent) => void;
  onUnreachable?: (notice: UnreachableNotice) => void;
  transforms?: Record<string, TransformFunction>;
  context?: FluxNodeRunContext;
  correlationId?: string;
  idempotencyKey?: string;
};

/**
 * How `FluxIQ.follow` reads a run, most likely one started elsewhere (`startRun`, the chat, another client):
 *
 * - `after`: the event to read on from (0 for all); `signal`: aborting it stops following, never the run;
 * - `node`: the FluxNode whose `check` answers a `check_needed`; `onPersonNeeded`, `transforms`: as a run's;
 * - `onEvent`: sees every event; `onUnreachable`: told on every wait while the server cannot be reached.
 *
 * Only what has a handler here is answered: an event this process cannot answer is left for the one that can.
 */
export type FollowOptions = Pick<RunOptions, "onPersonNeeded" | "onEvent" | "onUnreachable" | "transforms"> & {
  after?: number;
  signal?: AbortSignal;
  node?: AnyFluxNode;
};

/** A run whose outputs passed: `outputs` is typed by the node's zod outputs, and `null` where the node declares none and the run had no data to give. */
export type AchievedRun<O> = Omit<FluxNodeRunResult, "status" | "outputs"> & { status: "achieved"; outputs: O };

/**
 * A run that ended without passing: its budget is gone (`budget_out`), the program
 * stopped it (`stopped`), a person must act (`waiting_for_person`), or it failed
 * (`failed`: `endingCode` names why and `endingCause` says it in plain words, and there
 * is nothing to resume). `outputs` is the best partial result, if any; `resumeHandle`
 * continues a budget-out or waiting run, and a stop a person pressed.
 */
export type UnfinishedRun = Omit<FluxNodeRunResult, "status"> & { status: "budget_out" | "stopped" | "waiting_for_person" | "failed" };

/** Every way a run ends. Narrow on `status` to get typed `outputs`. */
export type RunOutcome<O> = AchievedRun<O> | UnfinishedRun;
