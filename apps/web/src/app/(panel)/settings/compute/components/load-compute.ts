import { computeRequest } from "./compute-request";
import { ComputeRequestError } from "./compute-request-error";
import type { CloudAccountRow, DemandRow, HostRow, PoolRow } from "./types";

export type ComputeSnapshot = { hosts: HostRow[]; pools: PoolRow[]; demand: DemandRow[]; accounts: CloudAccountRow[]; nowMs: number };

/**
 * Everything the page shows, read together. A server that runs no compute answers 404 `compute.disabled`:
 * that is a state the page explains (null), not an error. Any other failure throws, so the page offers Try again.
 */
export async function loadCompute(signal: AbortSignal): Promise<ComputeSnapshot | null> {
  try {
    const [hosts, pools, demand, accounts] = await Promise.all([
      computeRequest<{ hosts: HostRow[] }>("GET", "/hosts", { signal }),
      computeRequest<{ pools: PoolRow[] }>("GET", "/pools", { signal }),
      computeRequest<{ demand: { pools: DemandRow[] } }>("GET", "/demand", { signal }),
      computeRequest<{ accounts: CloudAccountRow[] }>("GET", "/cloud-accounts", { signal })
    ]);
    return { hosts: hosts.hosts, pools: pools.pools, demand: demand.demand.pools, accounts: accounts.accounts, nowMs: Date.now() };
  } catch (error) {
    if (error instanceof ComputeRequestError && error.code === "compute.disabled") return null;
    throw error;
  }
}
