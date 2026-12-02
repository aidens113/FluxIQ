// Whether a person may name a project as a FluxNode's home (t1114 phase B2): the panel's own project decision, the
// program registry's answer to reading that project's Flows, so there is one rule for the panel and for FluxNodes.

import type { FluxNodeProjectAccess } from "../../../framework/automation-service/service/fluxnode/index.ts";
import type { IdentityAccessService } from "../../identity-access/index.ts";
import type { GlobalProgramApiRegistry } from "../api.ts";
import { directoryActor } from "../key-access/index.ts";

export type FluxNodeProjectAccessInput = {
  api: Pick<GlobalProgramApiRegistry, "decideUnrecorded">;
  /** The people the registry's decisions are made for: the host's identity source when it has one, else this runtime's. */
  identity: () => Promise<Pick<IdentityAccessService, "snapshot">>;
};

/**
 * An enabled person is decided as their role allows on that project (a paired client with only what a paired client
 * may use); anyone else is refused. A decision that could not be made rejects, and is never read as allowed.
 */
export function fluxNodeProjectAccess(input: FluxNodeProjectAccessInput): FluxNodeProjectAccess {
  return async (person, projectId) => {
    const actor = await directoryActor(await input.identity(), person.actorUserId, person.actorSessionId, person.via === "paired_client");
    if (!actor) return false;
    const decided = await input.api.decideUnrecorded({ actor, action: "studio:ListFlows", permission: "programs.read", resources: { kind: "project", projectId }, programId: "automation-studio" });
    if (!decided.allowed && (decided.decision === null || decided.decision.failure !== undefined)) throw new Error("project access undecided");
    return decided.allowed;
  };
}
