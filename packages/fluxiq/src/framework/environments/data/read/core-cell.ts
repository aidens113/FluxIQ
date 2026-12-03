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
 * (`withoutEnvironmentSecretValues`), and every text and key but a record's own
 * goes through `text`, which withholds one that repeats what may not be kept.
 */
export function environmentCoreCell(rules: EnvironmentNodeRules, value: JsonValue, text: (value: string) => string): JsonValue {
  if (typeof value === "string") return text(value);
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => environmentCoreCell(rules, item, text));
  if (!isEnvironmentAnsweredNode(value)) return cells(rules, Object.entries(value), text);
  const inner = cells(rules, Object.entries(value).filter(([key]) => !NODE_KEYS.has(key)), text);
  const written = environmentRowNode(rules, value as unknown as EnvironmentNode);
  const others = Object.entries(value.attributes as JsonObject).filter(([name]) => !Object.hasOwn(written.rowNode.attributes, name) && !isEnvironmentNodeReference(rules.attributes[name]));
  return { ...inner, ...(others.length > 0 ? { attributes: cells(rules, others, text) } : {}), rowNode: written.rowNode as unknown as JsonObject };
}

/** The entries as one object; a key `text` withheld is numbered where another was, so none is lost. */
function cells(rules: EnvironmentNodeRules, entries: readonly [string, JsonValue][], text: (value: string) => string): JsonObject {
  const taken = new Set<string>();
  return Object.fromEntries(entries.map(([key, value]): [string, JsonValue] => {
    const said = text(key);
    let name = said;
    for (let count = 2; taken.has(name); count += 1) name = `${said} #${count}`;
    taken.add(name);
    return [name, environmentCoreCell(rules, value, text)];
  }));
}
