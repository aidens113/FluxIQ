import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";

/** A node that earns a line, with the line-earning nodes beneath it. `shape` is its shown attribute names, its actions and its children's shapes. */
export type EnvironmentViewEntry = { node: EnvironmentNode; children: EnvironmentViewEntry[]; shape: string };
