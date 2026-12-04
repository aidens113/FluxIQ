import { deepFold } from "@fluxiq/contracts/core";
import { isEnvironmentNodeReference, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentRowNode } from "../../targets/index.ts";
import { isEnvironmentAnsweredNode } from "./answered-node.ts";
import { environmentNumberedNames } from "./numbered-names.ts";

/** The keys of a node that name it to its client and say what is secret on it; its attributes are in its record. */
const NODE_KEYS = new Set(["ref", "secret", "attributes"]);

/**
 * A value a client answered, as Core keeps it: the same JSON, with every
 * environment node in it, at any depth, as a row node Core wrote
 * (`environmentRowNode`: its attributes, never its `ref`, and never a bare
 * record, which would read as the target a step was saved on) beside whatever
 * else the node held, so an item's whole hierarchy stays. Attribute values no
 * record can hold stay beside it too, but not another node's ref. Secret values are already gone
 * (`withoutEnvironmentSecretValues`), and every text and key but a record's own
 * goes through `text`, which withholds one that repeats what may not be kept.
 */
export function environmentCoreCell(rules: EnvironmentNodeRules, value: JsonValue, text: (value: string) => string): JsonValue {
  return deepFold<JsonValue, JsonValue>(value, (at) => {
    if (typeof at === "string") return { result: text(at) };
    if (typeof at !== "object" || at === null) return { result: at };
    if (Array.isArray(at)) return { inner: at, close: (items) => items };
    const node = isEnvironmentAnsweredNode(at);
    const all = Object.entries<JsonValue>(at);
    const entries = node ? all.filter(([key]) => !NODE_KEYS.has(key)) : all;
    const names = namesOf(entries, text);
    const inner = entries.map(([, item]) => item);
    if (!node) return { inner, close: (items) => named(names, items) };
    const written = environmentRowNode(rules, at as unknown as EnvironmentNode);
    const others = Object.entries(at.attributes as JsonObject).filter(([name]) => !Object.hasOwn(written.rowNode.attributes, name) && !isEnvironmentNodeReference(rules.attributes[name]));
    const otherNames = namesOf(others, text);
    return {
      inner: [...inner, ...others.map(([, item]) => item)],
      close: (items) => ({ ...named(names, items), ...(others.length > 0 ? { attributes: named(otherNames, items.slice(names.length)) } : {}), rowNode: written.rowNode as unknown as JsonObject })
    };
  });
}

/** The entries' keys as `text` leaves them; one it withheld is numbered where another was, so none is lost. */
function namesOf(entries: readonly [string, JsonValue][], text: (value: string) => string): string[] {
  const numbered = environmentNumberedNames();
  return entries.map(([key]) => numbered(text(key)));
}

function named(names: readonly string[], items: readonly JsonValue[]): JsonObject {
  return Object.fromEntries(names.map((name, at): [string, JsonValue] => [name, items[at]!]));
}
