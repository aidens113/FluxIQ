import { Buffer } from "node:buffer";
import { environmentViewSchema, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import { coreShowMoreParamsSchema, type CoreShowMoreParams } from "../../../../runtime/environment-nodes/index.ts";

/** The key's length, as the run's own key is made (`../run-views.ts`). */
const KEY_BYTES = 32;
/** An id as Core mints it: `n` and the digest's base32 characters. */
const ID = /^n[a-z2-7]{4,52}$/u;

/** A view read back, with the id each of its nodes had. */
export type EnvironmentDecodedView = { view: EnvironmentView; ids: Map<EnvironmentNode, string> };

/** A run read back from its stored copy (`./encode.ts`). `presented` is `assigned` itself when the view last shown was the one last assigned. */
export type EnvironmentDecodedRun = { key: Uint8Array; given: string[]; assigned: EnvironmentDecodedView; presented?: EnvironmentDecodedView; showings: CoreShowMoreParams[] };

/**
 * The run a stored copy holds, or nothing when it is not one: a copy that
 * does not read whole, in every part, restores nothing, so a restarted host
 * refuses the ids it held rather than guess at them.
 */
export function decodeEnvironmentRun(stored: JsonValue): EnvironmentDecodedRun | undefined {
  const value = record(stored);
  if (value === undefined || typeof value.key !== "string" || !Array.isArray(value.given) || !Array.isArray(value.showings)) return undefined;
  const key = new Uint8Array(Buffer.from(value.key, "base64"));
  if (key.byteLength !== KEY_BYTES || Buffer.from(key).toString("base64") !== value.key) return undefined;
  const given = value.given.filter((id): id is string => typeof id === "string" && ID.test(id));
  if (given.length !== value.given.length) return undefined;
  const showings: CoreShowMoreParams[] = [];
  for (const showing of value.showings) {
    const parsed = coreShowMoreParamsSchema.safeParse(showing);
    if (!parsed.success) return undefined;
    showings.push(parsed.data);
  }
  const assigned = decodedView(value.assigned);
  if (assigned === undefined) return undefined;
  const presented = value.presented === undefined ? undefined : value.presented === "assigned" ? assigned : decodedView(value.presented);
  if (value.presented !== undefined && presented === undefined) return undefined;
  const known = new Set(given);
  for (const view of presented === undefined ? [assigned] : [assigned, presented]) for (const id of view.ids.values()) if (!known.has(id)) return undefined;
  return { key, given, assigned, ...(presented !== undefined ? { presented } : {}), showings };
}

/** A stored view, every node with its id, and the whole of it a view as the contract shapes one (`environmentViewSchema`). */
function decodedView(stored: unknown): EnvironmentDecodedView | undefined {
  const value = record(stored);
  if (value === undefined || !Array.isArray(value.nodes)) return undefined;
  const { nodes: storedNodes, ...rest } = value;
  const ids = new Map<EnvironmentNode, string>();
  const seen = new Set<string>();
  const nodes: EnvironmentNode[] = [];
  for (const node of storedNodes) {
    const decoded = decodedNode(node, ids, seen);
    if (decoded === undefined) return undefined;
    nodes.push(decoded);
  }
  const view = { ...rest, nodes } as EnvironmentView;
  return environmentViewSchema.safeParse(view).success ? { view, ids } : undefined;
}

/**
 * A stored node, its id standing where its `ref` did: no client is ever sent a
 * ref of a view read back, and what refers to the node holds its id. Its shape
 * is checked with its view's.
 */
function decodedNode(stored: unknown, ids: Map<EnvironmentNode, string>, seen: Set<string>): EnvironmentNode | undefined {
  const value = record(stored);
  if (value === undefined || typeof value.id !== "string" || !ID.test(value.id) || seen.has(value.id)) return undefined;
  const { id: _id, children: storedChildren, ...rest } = value;
  const id = value.id;
  const node = { ...rest, ref: id } as EnvironmentNode;
  seen.add(id);
  ids.set(node, id);
  if (storedChildren !== undefined) {
    if (!Array.isArray(storedChildren)) return undefined;
    const children: EnvironmentNode[] = [];
    for (const child of storedChildren) {
      const decoded = decodedNode(child, ids, seen);
      if (decoded === undefined) return undefined;
      children.push(decoded);
    }
    node.children = children;
  }
  return node;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
