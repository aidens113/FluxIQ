// The carry-ons this FluxNode service has under way (t1114 B14). Two resumes of one attempt at once (a double press, a
// retry before the first answered) are one carry-on: the second waits for the first's launch and is given the same run,
// as two starts of one execution are (`../act-scope/`). The decision itself refuses a second claim of a live attempt,
// which is what a resume made through another service over the same Core is told.

import type { AutomationStudioService } from "../../../service.ts";
import { fluxNodeCarriedLaunch, type FluxNodeCarriedAttempt, type FluxNodeCarriedLaunch } from "./carried-launch.ts";

export class FluxNodeCarryOns {
  private readonly going = new Map<string, Promise<FluxNodeCarriedLaunch<unknown>>>();

  /** Carries the attempt on (`./carried-launch.ts`), or answers what the carry-on of it already under way answered. */
  async launch<L>(service: AutomationStudioService, at: FluxNodeCarriedAttempt, launch: () => Promise<L>, ended: (launched: L) => Promise<void>, released?: () => void): Promise<FluxNodeCarriedLaunch<L>> {
    const key = JSON.stringify([at.projectId, at.attemptId]);
    const held = this.going.get(key);
    if (held) return await held as FluxNodeCarriedLaunch<L>;
    let over!: () => void;
    const finished = new Promise<void>((resolve) => { over = resolve; });
    const carried = fluxNodeCarriedLaunch(service, at, launch, async (run) => {
      try {
        await ended(run);
      } finally {
        over();
      }
    }, released);
    this.going.set(key, carried);
    void finished.then(() => {
      if (this.going.get(key) === carried) this.going.delete(key);
    });
    try {
      const outcome = await carried;
      if ("refused" in outcome) over();
      return outcome;
    } catch (error) {
      over();
      throw error;
    }
  }
}
