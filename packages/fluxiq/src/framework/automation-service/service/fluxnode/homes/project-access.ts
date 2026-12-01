// Whether a person may use a project they name as a FluxNode's home (t1114 phase B2). The answer is the panel's own
// project access decision, the one its program reads of a project's Flows are decided by (the program registry's IAM
// decision on the project, `programs/_shared/api.ts`). The framework declares this port and the program that holds that
// decision satisfies it, so there is one rule for both doors.

import type { FluxNodeCaller } from "../fluxnode-service.ts";

/** A signed-in person as the FluxNode service sees them. */
export type FluxNodePersonCaller = Extract<FluxNodeCaller, { principal: "person" }>;

/** Whether `person` may use project `projectId`. Rejects when the decision could not be made, which is never an allow. */
export type FluxNodeProjectAccess = (person: FluxNodePersonCaller, projectId: string) => Promise<boolean>;
