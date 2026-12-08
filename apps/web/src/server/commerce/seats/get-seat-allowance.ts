import { getCommerceBilling } from "../service";
import { seatAllowance } from "./seat-allowance";
import type { SeatAllowance } from "./types";

/**
 * The running server's seats of one account, read fresh on every call from
 * the commerce ledger and the platform store. The platform services are
 * loaded on use: their composition imports commerce, so a static import here
 * would close a load cycle.
 */
export async function getSeatAllowance(accountId: string): Promise<SeatAllowance> {
  const billing = await getCommerceBilling();
  const { getPlatformServices } = await import("../../provisioning-listener");
  const { store } = await getPlatformServices();
  return seatAllowance({
    entitlement: async (account) => billing === null ? null : billing.getEntitlement(account),
    workspaces: { listWorkspaces: () => store.listWorkspaces(), listMembershipsOfWorkspace: (workspaceId) => store.listMembershipsOfWorkspace(workspaceId) }
  }, accountId);
}
