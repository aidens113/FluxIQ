import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";

/** The id of the node a ref names in one view; nothing when no one node of it has that ref. */
export type EnvironmentNodeIdOfRef = (ref: string) => string | undefined;

/** Reads a view's ids by its nodes' refs. A ref two nodes share names neither. */
export function environmentNodeIdsByRef(ids: ReadonlyMap<EnvironmentNode, string>): EnvironmentNodeIdOfRef {
  let byRef: Map<string, string | undefined> | undefined;
  return (ref) => {
    if (byRef === undefined) {
      byRef = new Map();
      for (const [node, id] of ids) byRef.set(node.ref, byRef.has(node.ref) ? undefined : id);
    }
    return byRef.get(ref);
  };
}
