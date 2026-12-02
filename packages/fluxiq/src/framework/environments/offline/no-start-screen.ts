import { ClientGatewayRequiredCommandContext, type ClientGatewayCommandContext } from "../../../client-gateway/index.ts";
import type { EnvironmentDispatchOutcome } from "../dispatch/index.ts";

const ENVIRONMENT_NO_START_SCREEN_CODE = "environment.recording_has_no_start_screen";

/**
 * What the offline engine answers a step with when its recording holds no screen to begin in: that
 * it cannot place the step, and why, in words for the person reading the run's note. Nothing was
 * done, and nothing is guessed: the recording's other steps are not run against a screen invented
 * for it.
 */
export async function environmentNoStartScreenOutcome(commandContext: ClientGatewayCommandContext | undefined): Promise<EnvironmentDispatchOutcome> {
  if (commandContext !== undefined) await ClientGatewayRequiredCommandContext.stop(commandContext, ENVIRONMENT_NO_START_SCREEN_CODE);
  const message = "This recording does not hold the screen its first step began on (it was made before Core kept that screen, or by a client that cannot send it), so the offline engine cannot find the Flow's steps in it. A new exploration or repair records one it can run.";
  return {
    status: "rejected",
    payload: {},
    message,
    error: ENVIRONMENT_NO_START_SCREEN_CODE,
    failure: { category: "blocked_by_capability_or_policy", code: ENVIRONMENT_NO_START_SCREEN_CODE, retryable: false, stage: "dispatch", effect: "unacted", certainNoEffect: true }
  };
}
