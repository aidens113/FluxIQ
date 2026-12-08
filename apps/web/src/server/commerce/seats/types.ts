import type { CommerceEntitlement, PlatformStore } from "fluxiq/platform";

/** An account's seats: how many people its organisation workspaces may hold, and how many they hold now. */
export type SeatAllowance = { limit: number; used: number };

/**
 * What `seatAllowance` reads: the account's entitlement (null when this
 * server bills nothing) and the platform store's workspaces and memberships,
 * read only.
 */
export type SeatAllowanceDeps = {
  entitlement(accountId: string): Promise<Pick<CommerceEntitlement, "grants"> | null>;
  workspaces: Pick<PlatformStore, "listWorkspaces" | "listMembershipsOfWorkspace">;
};
