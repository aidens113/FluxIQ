import { AutomationStudioTaskAttemptClosed } from "./closed-error.ts";
import { AutomationStudioHeldRunAllowance } from "../../../run-control/index.ts";
import { AutomationStudioTaskAttemptPlace } from "./place.ts";
import { automationStudioServiceTaskAttemptsOf } from "./service-attempts.ts";

/**
 * Runs one task attempt's whole build as one of this service's (`../../../service.ts`, the build's entry), handing it the
 * closing signal of the place it holds (`./place.ts`), which is the service's and the place's own: it counts as in flight until it ends, however it ends, and a closing service
 * waits for it (`./close.ts`). The whole build, not the attempt alone: what the build does after its attempt answers
 * (keeping the attempt's recording, ending the build) writes too, and must land before the stores close. A service
 * that has started to close starts no new one.
 *
 * Where its host gives a held run an allowance (`../../../run-control/held-allowance.ts`), a hold that lasts it gives the
 * place back: the attempt parks, and the host is told (t1131 H-3).
 */
export async function trackAutomationStudioTaskAttempt<T>(owner: object, work: (closing: AbortSignal) => Promise<T>): Promise<T> {
  const held = automationStudioServiceTaskAttemptsOf(owner);
  const callerClosing = AutomationStudioTaskAttemptPlace.callerClosingSignal();
  if (held.closing.signal.aborted || callerClosing?.aborted) throw new AutomationStudioTaskAttemptClosed();
  // Started at once, so it is counted and hears the signal from the moment it is accepted; a throw becomes its rejection.
  const place = new AutomationStudioTaskAttemptPlace(owner, held, callerClosing);
  const host = AutomationStudioHeldRunAllowance.current();
  const allowance = host && new AutomationStudioHeldRunAllowance(host.ms, () => {
    if (place.giveBack()) host.over();
  });
  const running = (async () => await AutomationStudioHeldRunAllowance.within(allowance, () => place.within(() => work(place.closing.signal))))();
  const counted = running.then(() => undefined, () => undefined);
  held.running.add(counted);
  void counted.then(() => held.running.delete(counted));
  return await running;
}
