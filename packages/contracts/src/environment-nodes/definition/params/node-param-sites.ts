import type { EnvironmentAction } from "../action/index.ts";
import { environmentNodeIdTree, type EnvironmentNodeIdTree } from "../node-id/index.ts";

/**
 * One place in a call's parameters where a node id belongs, by its path
 * (`target`, `columns.0.node`), and the value there. `above` marks a value that
 * stands where a list or an object of node ids belongs, so the ids beneath it
 * cannot be read: one value bound as a whole, or simply another kind.
 */
export type EnvironmentNodeParamSite = { path: string; value: unknown; above?: true };

/**
 * Every place where an action's call holds a node id, in declared order; a
 * place it leaves out is none. The parameters need not fit the action's schema:
 * a saved step's hold what stands in for an id.
 */
export function environmentNodeParamSites(action: EnvironmentAction, params: Readonly<Record<string, unknown>>): EnvironmentNodeParamSite[] {
  const tree = environmentNodeIdTree(action.params);
  if (tree === undefined || tree.kind !== "object") return [];
  return tree.keys.flatMap(([name, inner]) => sites(inner, Object.hasOwn(params, name) ? params[name] : undefined, [name]));
}

function sites(tree: EnvironmentNodeIdTree, value: unknown, at: readonly string[]): EnvironmentNodeParamSite[] {
  if (value === undefined) return [];
  const path = at.join(".");
  if (tree.kind === "id") return [{ path, value }];
  if (tree.kind === "list") {
    if (!Array.isArray(value)) return [{ path, value, above: true }];
    return value.flatMap((item: unknown, index) => sites(tree.item, item, [...at, String(index)]));
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [{ path, value, above: true }];
  const held = value as Record<string, unknown>;
  const keys = Object.keys(held);
  // An object with none of the keys declared here is not the object the action takes: a binding, say.
  if (keys.length > 0 && !keys.some((key) => tree.declared.includes(key))) return [{ path, value, above: true }];
  return tree.keys.flatMap(([name, inner]) => sites(inner, Object.hasOwn(held, name) ? held[name] : undefined, [...at, name]));
}
