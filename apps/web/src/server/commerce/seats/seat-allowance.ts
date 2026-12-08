import { seatLimit } from "fluxiq/platform";
import type { SeatAllowance, SeatAllowanceDeps } from "./types";

/**
 * An account's seats (interface S1). `limit` is `seatLimit` of its
 * entitlement: the seat line's quantity while its plan admits new work, 0
 * otherwise, and 0 on a server that bills nothing. `used` is the distinct
 * people holding a membership that is not removed (active, or suspended and
 * so able to resume) in the account's organisation workspaces: those whose
 * `ownerUserId` is the account, the same field that names who pays for a
 * workspace everywhere else.
 */
export async function seatAllowance(deps: SeatAllowanceDeps, accountId: string): Promise<SeatAllowance> {
  const [entitlement, workspaces] = await Promise.all([deps.entitlement(accountId), deps.workspaces.listWorkspaces()]);
  const people = new Set<string>();
  for (const workspace of workspaces) {
    if (workspace.kind !== "organisation" || workspace.ownerUserId !== accountId) continue;
    for (const membership of await deps.workspaces.listMembershipsOfWorkspace(workspace.workspaceId)) {
      if (membership.workspaceId === workspace.workspaceId && membership.status !== "removed") people.add(membership.userId);
    }
  }
  return { limit: entitlement === null ? 0 : seatLimit(entitlement), used: people.size };
}
