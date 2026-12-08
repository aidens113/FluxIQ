import { cookies } from "next/headers";
import { currentFluxIQUser } from "../../../lib/auth";
import { panelRouteActor } from "../../../lib/app-route-iam";
import { workspaceFluxIQ } from "../../../lib/workspaces";

const PROGRAM = "automation-studio";

/**
 * Which of `needs` the signed-in person may do on their workspace, decided the way the panel decides a read of its own
 * (`decideUnrecorded` for the person's role and policies): an action is in the set only when allowed. A decision that
 * cannot be made leaves the action out, so a page lists a tool only when it can say the person may use it. Server only.
 */
export async function panelActionsAllowed(needs: readonly { readonly action: string; readonly permission: "programs.read" | "identity.manage" }[]): Promise<ReadonlySet<string>> {
  const allowed = new Set<string>();
  if (needs.length === 0) return allowed;
  const auth = await currentFluxIQUser();
  if (!auth) return allowed;
  const lease = await workspaceFluxIQ({ cookies: await cookies() });
  if (!lease) return allowed;
  try {
    const actor = panelRouteActor(auth);
    for (const { action, permission } of needs) {
      try {
        const result = await lease.fluxiq.programs.api.decideUnrecorded({ actor: { ...actor, channel: "panel" }, action, permission, resources: { kind: "workspace" }, programId: PROGRAM });
        if (result.allowed) allowed.add(action);
      } catch {
        // best-effort: a decision that cannot be made leaves the action out.
      }
    }
  } finally {
    lease.release();
  }
  return allowed;
}
