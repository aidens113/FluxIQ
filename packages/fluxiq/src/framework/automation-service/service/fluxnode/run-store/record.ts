// A FluxNode run as the run store keeps it (t1114 I-2): enough to read it back after Core restarts, to resume
// or carry it on, and to answer a repeated idempotency key with it.
//
// **No secret input value is ever kept.** The run's inputs are stored with each secret value withheld, and
// `secretsWithheld` says so: such a run reads back and lists as it was, but cannot be resumed from the record,
// because what it would continue with was never written down. Events and the result were already withheld
// as they were told (`../fluxnode-run.ts`).

import type { FluxNodeRunEvent, FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeRunOwner } from "../callers/index.ts";
import type { FluxNodeRunCarried, FluxNodeRunTarget } from "../fluxnode-run.ts";

export type FluxNodeRunRecord = {
  kind: "fluxnode_run";
  schemaVersion: 1;
  runId: string;
  owner: FluxNodeRunOwner;
  target: FluxNodeRunTarget;
  /** The FluxNode's kind: a pipeline is resumed from its registration, never its spec. */
  pipeline: boolean;
  /** The home project the run's Flow lives in (`context.home`); absent, the owner project. */
  home?: string | undefined;
  carried: FluxNodeRunCarried;
  secretsWithheld: boolean;
  startedAt: number;
  eventsPath: string;
  budgetUsd?: number | undefined;
  /** The idempotency key that started it, in its owner's slot (`../callers/key-slot.ts`), and its request's digest. */
  idempotency?: { slot: string; digest: string } | undefined;
  /** The attempt segment the run ran (`../fluxnode-run.ts`), once its attempt answered: how a carried-on attempt's evidence finds its earlier segments. */
  segmentRunId?: string | undefined;
  events: FluxNodeRunEvent[];
  result?: FluxNodeRunResult | undefined;
};
