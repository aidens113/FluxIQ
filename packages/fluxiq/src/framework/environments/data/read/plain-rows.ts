import type { Environment, EnvironmentDataColumn } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { isEnvironmentAnsweredNode } from "./answered-node.ts";
import { environmentDataAttributeShown } from "./attribute-shown.ts";
import { environmentFoldedKey } from "./folded-key.ts";

/** The column of a row that is a node itself, holding that node. */
const NODE_COLUMN = "node";
/** The column of a row that is one value and no object: Core's own name, which no client wrote. */
const VALUE_COLUMN = "value";

/**
 * A bare list of rows, for a client that declares no columns: every key any row
 * holds is a column. Nobody declared them, so the environment's `showToModel`
 * setting says what the model is shown: a key that names an attribute the
 * environment shows, and any other only as far as its values are nodes, which are
 * shown by their shown attributes (`node` columns, where every value is one). Every other key
 * is `hidden`: captured whole and shown to nobody. An entry that is not an
 * object is a row of one column, `value`. Where every entry is an environment
 * node, a row is the attributes the environment shows of it, its children, and
 * the node itself under `node`. Undefined for anything that is not a list.
 */
export function environmentPlainRows(environment: Environment, data: JsonValue): { columns: EnvironmentDataColumn[]; rows: JsonObject[] } | undefined {
  if (!Array.isArray(data)) return undefined;
  const items = data.filter(isEnvironmentAnsweredNode);
  if (items.length > 0 && items.length === data.length) return nodeRows(environment, items);
  const rows = data.map((entry): JsonObject => (ofOneValue(entry) ? { [VALUE_COLUMN]: entry } : entry as JsonObject));
  const attributes = new Set(Object.keys(environment.attributes).filter((name) => environmentDataAttributeShown(environment, name)).map(environmentFoldedKey));
  const named = data.some((entry) => !ofOneValue(entry) && Object.hasOwn(entry as JsonObject, VALUE_COLUMN));
  const ours = (key: string): boolean => key === VALUE_COLUMN && !named;
  // What every row holds under each key, read once: many rows may each have keys of their own.
  const byKey = new Map<string, (JsonValue | undefined)[]>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      const cells = byKey.get(key) ?? [];
      byKey.set(key, cells);
      if (value !== null) cells.push(value);
    }
  }
  const columns = [...byKey].map(([key, cells]): EnvironmentDataColumn => {
    return cells.length > 0 && cells.every(isEnvironmentAnsweredNode) ? { key, node: true } : ours(key) || attributes.has(environmentFoldedKey(key)) ? { key } : { key, hidden: true };
  });
  return { columns, rows };
}

/** Whether an entry is one value of a row, a node among them, rather than an object of several. */
function ofOneValue(entry: JsonValue): boolean {
  return isEnvironmentAnsweredNode(entry) || !isRecord(entry);
}

function nodeRows(environment: Environment, items: readonly JsonObject[]): { columns: EnvironmentDataColumn[]; rows: JsonObject[] } {
  const shown = Object.keys(environment.attributes).filter((name) => environmentDataAttributeShown(environment, name));
  const named = new Set(shown);
  const free = (key: string): string => {
    let name = key;
    while (named.has(name)) name = `${name}_`;
    return name;
  };
  const node = free(NODE_COLUMN);
  const children = free("children");
  const rows = items.map((item): JsonObject => {
    const { children: below, ...rest } = item;
    const secret: JsonValue[] = Array.isArray(item.secret) ? item.secret : [];
    const attributes = item.attributes as JsonObject;
    const cells = shown.filter((name) => Object.hasOwn(attributes, name) && !secret.includes(name)).map((name): [string, JsonValue] => [name, attributes[name]!]);
    return { ...Object.fromEntries(cells), ...(below === undefined ? {} : { [children]: below }), [node]: rest };
  });
  const held = new Set(rows.flatMap((row) => Object.keys(row)));
  const columns = [...shown.map((name): EnvironmentDataColumn => ({ key: name, attribute: name })), { key: children }, { key: node, node: true as const }];
  return { columns: columns.filter((column) => held.has(column.key)), rows };
}

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
