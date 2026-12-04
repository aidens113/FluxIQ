import type { JsonObject } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** What an act was given to put into a control that keeps something secret: every value of it but its targets, where the screen it was aimed at marks one of them so. */
export function environmentSecretInputs(view: EnvironmentView | undefined, refs: Readonly<Record<string, string>>, params: JsonObject): unknown[] {
  const aimed = new Set(Object.values(refs));
  const left: EnvironmentNode[] = [...(view?.nodes ?? [])];
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    if (aimed.has(node.ref) && node.secret !== undefined && node.secret.length > 0) return Object.values(params);
    for (const child of node.children ?? []) left.push(child);
  }
  return [];
}
