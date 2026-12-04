import { deepFold } from "@fluxiq/contracts/json";
import { isEnvironmentNodeReference, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentRowNode } from "../../targets/index.ts";
import { isEnvironmentAnsweredNode } from "./answered-node.ts";

/** The keys of a node that name it to its client and say what is secret on it; its attributes are in its record. */
const NODE_KEYS = new Set(["ref", "secret", "attributes"]);

/**
 * A value a client answered, as Core keeps it: the same JSON, with every
 * environment node in it, at any depth, as a row node Core wrote
 * (`environmentRowNode`: its attributes, never its `ref`, and never a bare
 * record, which would read as the target a step was saved on) beside whatever
 * else the node held, so an item's whole hierarchy stays. Attribute values no
 * record can hold stay beside it too, but not another node's ref. Secret values are already gone
 * (`withoutEnvironmentSecretValues`), and every text, key and number is as the
 * client answered it.
 */
export function environmentCoreCell(rules: EnvironmentNodeRules, value: JsonValue): JsonValue {
  return deepFold<JsonValue, JsonValue>(value, (at) => {
    if (typeof at !== "object" || at === null) return { result: at };
    if (Array.isArray(at)) return { inner: at, close: (items) => items };
    const node = isEnvironmentAnsweredNode(at);
    const all = Object.entries<JsonValue>(at);
    const entries = node ? all.filter(([key]) => !NODE_KEYS.has(key)) : all;
    const names = entries.map(([key]) => key);
    const inner = entries.map(([, item]) => item);
    if (!node) return { inner, close: (items) => named(names, items) };
    const written = environmentRowNode(rules, at as unknown as EnvironmentNode);
    const others = Object.entries(at.attributes as JsonObject).filter(([name]) => !Object.hasOwn(written.rowNode.attributes, name) && !isEnvironmentNodeReference(rules.attributes[name]));
    return {
      inner: [...inner, ...others.map(([, item]) => item)],
      close: (items) => ({ ...named(names, items), ...(others.length > 0 ? { attributes: named(others.map(([name]) => name), items.slice(names.length)) } : {}), rowNode: written.rowNode as unknown as JsonObject })
    };
  });
}

function named(names: readonly string[], items: readonly JsonValue[]): JsonObject {
  return Object.fromEntries(names.map((name, at): [string, JsonValue] => [name, items[at]!]));
}
