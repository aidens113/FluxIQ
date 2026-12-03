import type { JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { environmentRowNodeRecord, environmentSavedNode } from "../../targets/index.ts";

/** The key the node of a value that is itself one node is held under. */
const ITSELF = "";

/**
 * The nodes a value holds as Core keeps them (a saved node, or the node a row
 * gave), by the field that holds each: the value itself, or a row's fields.
 */
export function environmentHeldNodes(value: JsonValue): ReadonlyMap<string, EnvironmentNodeIdentityRecord> {
  const own = nodeOf(value);
  if (own !== undefined) return new Map([[ITSELF, own]]);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return new Map();
  return new Map(Object.entries(value).flatMap(([field, held]): [string, EnvironmentNodeIdentityRecord][] => {
    const node = nodeOf(held);
    return node === undefined ? [] : [[field, node]];
  }));
}

function nodeOf(value: unknown): EnvironmentNodeIdentityRecord | undefined {
  return environmentSavedNode(value) ?? environmentRowNodeRecord(value);
}
