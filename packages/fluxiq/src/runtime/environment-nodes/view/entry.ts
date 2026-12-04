import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";

/**
 * A node that earns a line, with the line-earning nodes beneath it. `shape` is
 * what kind of node it is (`environmentNodeShape`), and `parts` the shapes of the
 * nodes directly beneath it, each once.
 */
export type EnvironmentViewEntry = { node: EnvironmentNode; children: EnvironmentViewEntry[]; shape: string; parts: ReadonlySet<string> };
