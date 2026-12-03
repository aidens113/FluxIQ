import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewLine } from "../line.ts";
import type { EnvironmentNodeShown } from "../shown.ts";

/** One node's line, what the model is shown of it, and the runs beneath it. `bytes` is the line's, with its line break. */
export type PlannedNode = { line: EnvironmentViewLine; bytes: number; shown: EnvironmentNodeShown; runs: PlannedRun[] };

/** A run of records as planned, every line written. `nodes` holds every record's captured nodes. */
export type PlannedRun = {
  id: string;
  depth: number;
  parentId?: string;
  nodes: readonly (readonly EnvironmentNode[])[];
  records: PlannedNode[][];
};
