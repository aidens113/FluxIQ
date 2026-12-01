import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";

/** A run of repeated siblings that was collapsed. `nodes` holds every captured member and is never cut. */
export type EnvironmentViewRun = {
  id: string;
  parentId?: string;
  total: number;
  shown: { startIndex: number; endIndexExclusive: number };
  nodes: readonly EnvironmentNode[];
};
