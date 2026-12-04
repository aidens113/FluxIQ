import { automationStudioServiceTaskAttemptsOf } from "./service-attempts.ts";

/**
 * How many task attempts this service has entered and not left (`./track.ts`). Read without
 * making anything but the record: it opens no storage and starts nothing, so a
 * workspace manager may ask at any time (`programs/_shared/runtime.ts`).
 */
export function automationStudioTaskAttemptsInFlight(owner: object): number {
  return automationStudioServiceTaskAttemptsOf(owner).running.size;
}
