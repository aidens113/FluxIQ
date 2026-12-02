// The projects FluxNodes live in (t1114 I-2): the owner project "FluxNodes" for a run that names no home, and
// one registry per home project a run names (`context.home`), each read back from its own Flows
// (`../owner-flows.ts`). A goal is saved through the registry its Flow belongs to.

import type { AutomationStudioService } from "../../../service.ts";
import { FluxNodeOwnerFlows, type FluxNodeRegisteredSpec } from "../owner-flows.ts";

export class FluxNodeHomes {
  private readonly homes = new Map<string, FluxNodeOwnerFlows>();

  constructor(readonly owner: FluxNodeOwnerFlows, private readonly service: AutomationStudioService, private readonly domainId: string | null | undefined, private readonly now: () => number) {}

  /** The registry for a home project, or the owner project's when none is named. */
  of(home: string | undefined): FluxNodeOwnerFlows {
    if (home === undefined) return this.owner;
    const known = this.homes.get(home);
    if (known) return known;
    const made = new FluxNodeOwnerFlows(this.service, this.domainId, this.now, home);
    this.homes.set(home, made);
    return made;
  }

  /** Saves a run's goal through the registry its Flow belongs to. */
  async instruct(registered: FluxNodeRegisteredSpec, goal: string, recordingIds?: readonly string[] | undefined): Promise<void> {
    await (registered.home ? this.of(registered.projectId) : this.owner).instruct(registered, goal, recordingIds);
  }
}
