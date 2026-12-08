/**
 * One change of a dedicated environment between running and not running, as
 * the environment controller saw it. `transitionId` is unique and stable for
 * the change: the same change reported twice carries the same id, which is
 * what keeps a retried start or stop from being billed twice.
 */
export type CommerceUsageRunningTransition = {
  transitionId: string;
  environmentId: string;
  accountId: string;
  workspaceId: string;
  state: "running" | "stopped";
  atMs: number;
};
