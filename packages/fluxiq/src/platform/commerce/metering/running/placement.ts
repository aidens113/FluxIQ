/**
 * Port: where an environment's compute comes from, as fleet's
 * `environmentPlacement` answers it; `undefined` when it has no placement.
 */
export type CommerceUsageRunningPlacement = (environmentId: string) => { poolId: string; poolOwner: "install" | "workspace" } | undefined;
