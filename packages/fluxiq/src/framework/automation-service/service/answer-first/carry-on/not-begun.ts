import type { AutomationStudioAnswerFirstAttemptPrior } from "./prior.ts";

/**
 * Whether a carried-on attempt had sent nothing to its target when it was carried on, as one that waited at its start for a
 * client to connect (`../client-wait/`), or one that ended waiting for its permission question nobody answered (t1131 finding 16). It is then begun as a new attempt is: its one permission question is asked, and
 * its saved Flow, none of whose steps went out, runs first. What a model was asked before it (reading the request) is no
 * part of that.
 */
export function automationStudioAnswerFirstNotBegun(prior: AutomationStudioAnswerFirstAttemptPrior | undefined): boolean {
  return prior !== undefined && prior.liveSteps === 0 && prior.path === "explore";
}
