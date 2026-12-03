import { environmentNodeIdTree, type EnvironmentNodeIdTree } from "../node-id/index.ts";
import type { EnvironmentAction } from "./type.ts";

/**
 * Where an action's parameters take environment node ids, as paths: a top-level
 * parameter by its name (`target`), one below it by its keys (`next.control`),
 * and any item of a list as `*` (`columns.*.node`). Where a call's own
 * parameters hold them is `environmentNodeParamSites`.
 */
export function environmentActionNodeParams(action: EnvironmentAction): readonly string[] {
  const tree = environmentNodeIdTree(action.params);
  return tree === undefined ? [] : paths(tree, []);
}

function paths(tree: EnvironmentNodeIdTree, at: readonly string[]): string[] {
  if (tree.kind === "id") return [at.join(".")];
  if (tree.kind === "list") return paths(tree.item, [...at, "*"]);
  return tree.keys.flatMap(([name, inner]) => paths(inner, [...at, name]));
}
