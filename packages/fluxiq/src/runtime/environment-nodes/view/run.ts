import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";

/**
 * A run of similar entries that was collapsed. `records` holds every captured
 * entry, each the node or the sibling nodes it is, and is never cut; `total` is
 * how many there are, and `shown` and a range asked for count them. `nodes` is
 * the same nodes, one after another.
 */
export type EnvironmentViewRun = {
  id: string;
  parentId?: string;
  total: number;
  shown: { startIndex: number; endIndexExclusive: number };
  records: readonly (readonly EnvironmentNode[])[];
  nodes: readonly EnvironmentNode[];
};
