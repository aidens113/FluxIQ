// The service's task attempts as whoever asks reads them. Asked from inside one of its attempts, `closing` is that
// attempt's own: aborted when the service closes, and when the attempt's host takes its place back (`./place.ts`,
// t1131 H-3). Asked from anywhere else, it is the service's (`./service-attempts.ts`).

import { AutomationStudioTaskAttemptPlace } from "./place.ts";
import { automationStudioServiceTaskAttemptsOf, type AutomationStudioTaskAttemptsHeld } from "./service-attempts.ts";

export function automationStudioTaskAttemptsHeldOf(owner: object): AutomationStudioTaskAttemptsHeld {
  return AutomationStudioTaskAttemptPlace.of(owner)?.held() ?? automationStudioServiceTaskAttemptsOf(owner);
}
