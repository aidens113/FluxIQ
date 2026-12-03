import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityValue, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentCanonicalText } from "./canonical.ts";
import type { EnvironmentSight } from "./sight.ts";

/**
 * The list a target is in one row of, and which part of the row it is, as text two rows of the
 * list share; `null` for a target that is in no list's row. The list is its nearest ancestor with
 * another child holding a node of the same id-forming attributes at the same depth: the "Add" of
 * each row. A row that is itself the target, named by its own text, is like no other row, so it
 * is no part of one: acts on two such rows keep the order they were recorded in.
 */
export function environmentRowPlace(rules: EnvironmentNodeRules, sight: EnvironmentSight, target: EnvironmentNode): string | null {
  const path = pathTo(sight.view.nodes, target);
  if (path === undefined) return null;
  const part = idOf(rules, target);
  for (let at = path.length - 2; at >= 0; at -= 1) {
    const list = path[at]!;
    const own = path[at + 1];
    const depth = path.length - 1 - at;
    const elsewhere = (list.children ?? []).some((row) => row !== own && holds(rules, row, part, depth - 1));
    if (elsewhere) return environmentCanonicalText({ list: idOf(rules, list), depth, part });
  }
  return null;
}

function pathTo(nodes: readonly EnvironmentNode[], target: EnvironmentNode): EnvironmentNode[] | undefined {
  for (const node of nodes) {
    if (node === target) return [node];
    const inside = pathTo(node.children ?? [], target);
    if (inside !== undefined) return [node, ...inside];
  }
  return undefined;
}

function holds(rules: EnvironmentNodeRules, node: EnvironmentNode, part: string, depth: number): boolean {
  if (depth === 0) return idOf(rules, node) === part;
  return (node.children ?? []).some((child) => holds(rules, child, part, depth - 1));
}

function idOf(rules: EnvironmentNodeRules, node: EnvironmentNode): string {
  return environmentCanonicalText(rules.identity.idFrom.map((name) => environmentNodeIdentityValue(node, name) ?? null));
}
