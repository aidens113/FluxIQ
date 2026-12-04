import type { EnvironmentDispatchOutcome } from "../dispatch/index.ts";

/** What a dispatch came to, as both paths Core takes to it say it. */
export type EnvironmentOutcomeResult = Pick<EnvironmentDispatchOutcome, "status" | "payload" | "message" | "error" | "failure">;

/** The one reading of a dispatch's outcome, for the IO output and the runtime adapter alike, so a run is told the same of a step whichever path it took. */
export function environmentOutcomeResult(outcome: EnvironmentDispatchOutcome): EnvironmentOutcomeResult {
  return {
    status: outcome.status,
    payload: outcome.payload,
    ...(outcome.message === undefined ? {} : { message: outcome.message }),
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    ...(outcome.failure === undefined ? {} : { failure: outcome.failure })
  };
}
