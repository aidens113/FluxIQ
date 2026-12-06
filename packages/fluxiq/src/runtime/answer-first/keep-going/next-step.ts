// What happens after a round. There is deliberately no "failed" here: a task
// ends only on a judged result, a budget gone, or a person's Stop. A call only a
// person can get past is no ending either: the run waits for them (`./refused-request.ts`).

import type { JsonObject } from "../../../core/index.ts";

export type AutomationStudioAnswerFirstNext =
  | { kind: "achieved" }
  | { kind: "budget_out"; why: "purse" | "empty_balance" | "finish_with_best" }
  | { kind: "stopped" }
  /** The model service is silent: wait, which costs nothing, and say so. */
  | { kind: "backoff"; waitMs: number; say: string }
  /**
   * Only a person can get past it: a key rejected or missing, an unknown model, a request the provider will not take and
   * Core could not change into one it does, a provider that said to come back later than Core sleeps, a call that throws
   * the same thing however often it is made. Never waited on or asked again, since it would go the same way. `why`
   * is the refusal in t1093's words ("the model provider refused the request: <its message>"), and `say` what the person
   * is told to do, which the run waits on.
   */
  | { kind: "refused"; why: string; say: string }
  /** Any stall or limit: start a round again from the page as it stands. */
  | { kind: "fresh_round"; why: string; note: JsonObject };
