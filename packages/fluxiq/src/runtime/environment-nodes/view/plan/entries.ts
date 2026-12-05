import { environmentNodeSecretNames, isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewEntry } from "../entry.ts";
import { environmentViewLineBytes } from "./line-bytes.ts";
import { environmentViewLineText } from "../line-text.ts";
import type { PlannedNode, PlannedRun } from "./planned.ts";
import { shownEnvironmentNodeReferences, type EnvironmentNodeIdOfRef } from "../references/index.ts";
import { environmentViewRunsOf } from "../runs/index.ts";
import type { EnvironmentNodeShown } from "../shown.ts";

/**
 * Plans how entries are laid out: every line written, once, whatever will be
 * shown of it, and the runs they stand in.
 */
export function planEnvironmentEntries(entries: readonly EnvironmentViewEntry[], context: { ids: ReadonlyMap<EnvironmentNode, string>; attributes: EnvironmentNodeAttributes; idOfRef: EnvironmentNodeIdOfRef }): PlannedRun[] {
  const { ids, attributes, idOfRef } = context;
  const idOf = (entry: EnvironmentViewEntry): string => {
    const id = ids.get(entry.node);
    if (id === undefined) throw new Error("An environment node with something to show has no id.");
    return id;
  };
  const plan: PlannedRun[] = [];
  // Siblings still to plan and the runs they go into: a list rather than calls inside calls, so depth never matters.
  const left: { siblings: readonly EnvironmentViewEntry[]; depth: number; parentId: string | undefined; into: PlannedRun[] }[] = [{ siblings: entries, depth: 0, parentId: undefined, into: plan }];
  const planNode = (entry: EnvironmentViewEntry, depth: number): PlannedNode => {
    const id = idOf(entry);
    const text = environmentViewLineText(id, entry.node, attributes, idOfRef, depth);
    const runs: PlannedRun[] = [];
    if (entry.children.length > 0) left.push({ siblings: entry.children, depth: depth + 1, parentId: id, into: runs });
    return { line: { key: id, text }, bytes: environmentViewLineBytes(text), shown: shownNode(id, entry.node, attributes, idOfRef), runs };
  };
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    const { siblings, depth, parentId, into } = at;
    for (const records of environmentViewRunsOf(siblings)) {
      const run: PlannedRun = { id: `run-${idOf(records[0]![0]!)}`, depth, nodes: records.map((record) => record.map(({ node }) => node)), records: records.map((record) => record.map((entry) => planNode(entry, depth))) };
      if (parentId !== undefined) run.parentId = parentId;
      into.push(run);
    }
  }
  return plan;
}

/** What the model is shown of a node: its attributes but for the secret ones and those that refer to other nodes, what its line says of those, and its actions. */
function shownNode(id: string, node: EnvironmentNode, attributes: EnvironmentNodeAttributes, idOfRef: EnvironmentNodeIdOfRef): EnvironmentNodeShown {
  const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
  const open: EnvironmentNodeAttributeMap = {};
  for (const [name, value] of Object.entries(node.attributes)) {
    if (!isSecret?.(name) && !isEnvironmentNodeReference(attributes[name])) open[name] = value;
  }
  const shown: EnvironmentNodeShown = { id, ref: node.ref, attributes: open, actions: node.actions ?? [] };
  const references = shownEnvironmentNodeReferences(node, attributes, idOfRef);
  if (Object.keys(references).length > 0) shown.references = references;
  return shown;
}
