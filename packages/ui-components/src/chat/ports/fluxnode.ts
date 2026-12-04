// The FluxNode run port: how the chat follows and controls a FluxNode run, the way
// every FluxNode caller does (`/api/fluxnode/v1/runs*`). The chat is a wrapper over
// FluxNode runs: a client supplies this port beside its conversation, and a turn
// whose answer carries `run.runId` is followed through it.
//
// **The view types are local and structural.** This package imports only `fluxiq/ui`
// and itself, so the contract's run events and results (`@fluxiq/contracts/fluxnode`)
// are restated here as the parts the chat reads; a client's adapter hands over the
// contract's records, which fit them. Requests never throw through a port.

import type { SecretInputNeeded } from "../../secret-inputs/index.ts";
import type { ChatResult } from "./result.ts";

/** `FluxNodeCost`: model calls, tokens and billed dollars. */
export type FluxNodeCostView = { calls: number; tokens: number; usd: number };

/** `FluxNodeVerdict`: what settled the run's outputs, if anything. */
export type FluxNodeVerdictView = { label: "confirmed" | "refuted" | "unverified"; by?: "type" | "check" | "judge"; reason?: string };

/** `FluxNodeRunOffline`: what the offline engine did in a run, and why when it did not run. */
export type FluxNodeOfflineView = { ran: boolean; verdict?: string; passed: number; failed: number; notCovered: number; note?: string };

/**
 * `FluxNodeRunResult`: how a run ended. `waitingFor` holds a wait's words, and `waitingReason` says what it is on: `person`, `setup`
 * (a missing model key or similar) or `client` (no client for its environment is connected). `secretInputsNeeded` names the inputs
 * to give again (`FluxNodeStartRequest.secretInputs`) to carry it on.
 * A `failed` run says why in `endingCode` (`offline_engine_failed`, `pipeline_failed` or `run_failed`) and `endingCause` (plain words).
 */
export type FluxNodeRunResultView = {
  runId: string;
  name: string;
  flowId?: string;
  status: "achieved" | "budget_out" | "stopped" | "waiting_for_person" | "failed";
  outputs?: unknown;
  verdict: FluxNodeVerdictView;
  path: "replayed" | "repaired" | "explored";
  cost: FluxNodeCostView;
  timings: { startedAt: number; endedAt: number; durationMs: number };
  resumeHandle?: string;
  waitingFor?: string;
  waitingReason?: "person" | "setup" | "client";
  secretInputsNeeded?: readonly SecretInputNeeded[];
  endingCode?: string;
  endingCause?: string;
  datasets?: ReadonlyArray<{ datasetId: string; runId?: string; name?: string; rowCount?: number }>;
  projectId?: string;
  attemptId?: string;
  offline?: FluxNodeOfflineView;
};

type EventCommon = { runId: string; seq: number; at: number };

/** `FluxNodeRunEvent`, as far as the chat reads one. The events that wait for code (`check_needed`, `transform_needed`) are the SDK's, and draw nothing. */
export type FluxNodeRunEventView =
  | (EventCommon & { type: "step"; flowId?: string; stepId: string; label: string; state: "started" | "succeeded" | "retrying" | "failed" | "skipped"; attempt?: number })
  | (EventCommon & {
    type: "activity";
    kind: "thought" | "tool" | "step" | "check" | "ask" | "note" | "recovery" | "status" | "project";
    title: string;
    status?: "started" | "succeeded" | "failed";
    ref?: string;
    detail?: string;
    flowId?: string;
  })
  | (EventCommon & {
    type: "offline";
    phase: "started" | "ended";
    scope: "after_draft" | "tool";
    outcome?: { passed: number; failed: number; notCovered: number; verdict: string };
    note?: string;
  })
  | (EventCommon & { type: "person_needed"; eventId: string; need: "sign_in" | "human_check" | "confirm" | "other"; reason: string; waitUntil?: number })
  | (EventCommon & { type: "check_needed" | "transform_needed"; eventId: string })
  | (EventCommon & { type: "cost"; cost: FluxNodeCostView; budgetUsd: number })
  | (EventCommon & { type: "ended"; result: FluxNodeRunResultView });

/** `FluxNodeRunStateBody`: a run as it stands; `result` is present exactly when it has ended. */
export type FluxNodeRunView = {
  runId: string;
  name: string;
  state: "running" | "achieved" | "budget_out" | "stopped" | "waiting_for_person" | "failed";
  startedAt: number;
  cost: FluxNodeCostView;
  waitingEventIds?: readonly string[];
  waitingCount?: number;
  result?: FluxNodeRunResultView;
};

/**
 * A run request, as far as the chat makes one: Run again names the FluxNode, Carry on
 * gives the resume handle, the budget to add and the inputs to give again, where the
 * run needs any. A client's adapter adds the rest (the context a conversation turn
 * carries), passes `secretInputs` on to Core and keeps, logs or stores none of it.
 */
export type FluxNodeStartRequest = {
  name?: string;
  resumeHandle?: string;
  addBudgetUsd?: number;
  secretInputs?: Record<string, unknown>;
  inputs?: Record<string, unknown>;
};

/** What a client supplies to let the chat follow and control FluxNode runs. */
export type FluxNodeRunPort = {
  start(request: FluxNodeStartRequest): Promise<ChatResult<{ runId: string; name?: string }>>;
  /** The run's events from `after` (a sequence number) on, until it ends. */
  events(runId: string, after?: number): AsyncIterable<FluxNodeRunEventView>;
  /** Answers a `person_needed` event. */
  answer(runId: string, eventId: string, answer: "done" | "declined", note?: string): Promise<ChatResult<void>>;
  stop(runId: string): Promise<ChatResult<void>>;
  control(runId: string, action: "take_over" | "hand_back"): Promise<ChatResult<void>>;
  read(runId: string): Promise<ChatResult<FluxNodeRunView>>;
};
