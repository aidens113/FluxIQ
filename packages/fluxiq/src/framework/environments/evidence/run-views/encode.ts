import { Buffer } from "node:buffer";
import { isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributes, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import { environmentNodeIdsByRef, environmentReferencedNodeIds, environmentViewNodes, type EnvironmentNodeIdOfRef } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentRunState, EnvironmentStoredNode, EnvironmentStoredView } from "./types.ts";

/**
 * What a run keeps in Core's build state so a restarted host goes on with its
 * ids (`../run-views.ts`): the key its ids are minted under, every id it gave
 * out, the view its ids were last assigned to and, when another, the view
 * last shown, each node with its id; the ranges of it shown since, in
 * order; and for how many reads' rows it gave out ids (`rowsGiven`). A node is kept as the client sent it, all but its `ref`, the attributes
 * it marks secret, and the refs an attribute that refers to other nodes holds
 * (`attributes` says which do), which are kept as those nodes' ids; so a view
 * read back renders as it rendered. Nothing until the run has assigned a view.
 *
 * `presented` is `"assigned"` when the view last shown is the one last
 * assigned, so a large view is written once.
 */
export function encodeEnvironmentRun(run: EnvironmentRunState, attributes: EnvironmentNodeAttributes, rowsGiven: number): JsonValue | undefined {
  if (run.assigned === undefined) return undefined;
  const stored: { [key: string]: JsonValue } = {
    key: Buffer.from(run.ids.storedKey()).toString("base64"),
    given: run.ids.given(),
    assigned: storedView(run.assigned, run.idMap, attributes),
    showings: run.showings.map((showing) => ({ run: showing.run, startIndex: showing.startIndex, endIndexExclusive: showing.endIndexExclusive })),
    rowsGiven
  };
  if (run.presented !== undefined && run.presentedIds !== undefined) stored.presented = run.presented === run.assigned ? "assigned" : storedView(run.presented, run.presentedIds, attributes);
  return stored;
}

/** How a view's nodes are written: their ids, the id each ref names there, and the attributes table. */
type Written = { ids: ReadonlyMap<EnvironmentNode, string>; idOfRef: EnvironmentNodeIdOfRef; attributes: EnvironmentNodeAttributes };

function storedView(view: EnvironmentView, ids: ReadonlyMap<EnvironmentNode, string>, attributes: EnvironmentNodeAttributes): JsonValue {
  const as: Written = { ids, idOfRef: environmentNodeIdsByRef(ids), attributes };
  const { nodes: _nodes, ...rest } = view;
  const encoded: EnvironmentStoredView = { ...rest, nodes: environmentViewNodes(view).map((node) => storedNode(node, as)) };
  return encoded as unknown as JsonValue;
}

function storedNode(node: EnvironmentNode, as: Written): EnvironmentStoredNode {
  const id = as.ids.get(node);
  if (id === undefined) throw new Error("An environment node in a run's view has no id.");
  const { ref: _ref, secret, attributes, children, ...rest } = node;
  const kept = new Set(secret ?? []);
  const open: EnvironmentNode["attributes"] = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (!kept.has(name)) open[name] = isEnvironmentNodeReference(as.attributes[name]) ? environmentReferencedNodeIds(value, as.idOfRef) : value;
  }
  const stored: EnvironmentStoredNode = { ...rest, id, attributes: open };
  if (children !== undefined) stored.children = children.length;
  return stored;
}
