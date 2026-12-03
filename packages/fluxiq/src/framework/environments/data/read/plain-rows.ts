import type { Environment, EnvironmentDataColumn } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { isEnvironmentAnsweredNode } from "./answered-node.ts";
import { environmentDataAttributeShown } from "./attribute-shown.ts";

/** The column of a row that is a node itself, holding that node. */
const NODE_COLUMN = "node";

/**
 * A bare list of rows, for a client that declares no columns: every key any row
 * holds is a column, in first-seen order, and an entry that is not an object is
 * a row of one column, `value`; a column whose every value is a node is a `node`
 * column. Where every entry is an environment node, a row is the attributes the
 * environment shows of it, its children, and the node itself under `node`.
 * Undefined for anything that is not a list.
 */
export function environmentPlainRows(environment: Environment, data: JsonValue): { columns: EnvironmentDataColumn[]; rows: JsonObject[] } | undefined {
  if (!Array.isArray(data)) return undefined;
  const items = data.filter(isEnvironmentAnsweredNode);
  if (items.length > 0 && items.length === data.length) return nodeRows(environment, items);
  const rows = data.map((entry): JsonObject => (isEnvironmentAnsweredNode(entry) || !isRecord(entry) ? { value: entry } : entry));
  const keys = new Set(rows.flatMap((row) => Object.keys(row)));
  const columns = [...keys].map((key): EnvironmentDataColumn => {
    const cells = rows.flatMap((row) => (Object.hasOwn(row, key) && row[key] !== null ? [row[key]] : []));
    return cells.length > 0 && cells.every(isEnvironmentAnsweredNode) ? { key, node: true } : { key };
  });
  return { columns, rows };
}

function nodeRows(environment: Environment, items: readonly JsonObject[]): { columns: EnvironmentDataColumn[]; rows: JsonObject[] } {
  const shown = Object.keys(environment.attributes).filter((name) => environmentDataAttributeShown(environment, name));
  const named = new Set(shown);
  const free = (key: string): string => (named.has(key) ? free(`${key}_`) : key);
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
