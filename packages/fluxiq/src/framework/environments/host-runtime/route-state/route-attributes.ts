import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";

/**
 * The attributes a route state names a node by, in declared order: the ones the
 * model is shown that also say which node it is (weighted, or part of its id).
 * A shown attribute that says only how the node is now (a typed value, a count)
 * does not, so it changes no route; neither does one the model never sees (a
 * place on the screen), so a route state holds nothing a model may not read.
 */
export function environmentRouteAttributes(rules: Pick<EnvironmentNodeRules, "attributes" | "identity">): string[] {
  const identifying = new Set(rules.identity.idFrom);
  return Object.entries(rules.attributes)
    .filter(([name, declaration]) => declaration.showToModel !== false && ((declaration.weight ?? 0) > 0 || identifying.has(name)))
    .map(([name]) => name);
}
