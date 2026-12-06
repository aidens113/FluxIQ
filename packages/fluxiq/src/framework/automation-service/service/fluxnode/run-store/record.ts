// A FluxNode run as the run store keeps it (t1114 I-2): enough to read it back after Core restarts, to resume
// or carry it on, and to answer a repeated idempotency key with it.
//
// **No secret input value is ever kept.** The run's inputs are stored with each secret value withheld
// (`../secrets/withheld-carried.ts`), and `secretsWithheld` says that an input holds one: such a run reads back and
// lists as it was, and its resume must give those inputs again (`secretInputs`, `../target-of.ts`), because what it
// would continue with was never written down. A record written from a run read back says so too, however often it is.
// Events and the result were already withheld as they were told (`../fluxnode-run.ts`).

import type { FluxNodeRunEvent, FluxNodeRunResult, FluxNodeRunSettings } from "@fluxiq/contracts/fluxnode";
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
  /** An input in `carried` had a secret withheld from it, so a resume must give it again. */
  secretsWithheld: boolean;
  startedAt: number;
  eventsPath: string;
  budgetUsd?: number | undefined;
  /** Every effective setting of the run with provenance (`../fluxnode-run.ts`). */
  settings?: FluxNodeRunSettings | undefined;
  /** The idempotency key that started it, in its owner's slot (`../callers/key-slot.ts`), and its request's digest. */
  idempotency?: { slot: string; digest: string } | undefined;
  /** The attempt segment the run ran (`../fluxnode-run.ts`), once its attempt answered: how a carried-on attempt's evidence finds its earlier segments. */
  segmentRunId?: string | undefined;
  /** The attempt the run works on, once its row is on the record (`../fluxnode-run.ts`): what a run with no ending is read back as having been cut off in. */
  attemptId?: string | undefined;
  events: FluxNodeRunEvent[];
  result?: FluxNodeRunResult | undefined;
};
