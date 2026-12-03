import type { EnvironmentNode, EnvironmentNodeAttributeValue, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { screenedEnvironmentViewText, screenedEnvironmentViewValue, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { ENVIRONMENT_ROUTE_LIST_SEPARATOR } from "./list-separator.ts";
import { environmentRouteAttributes } from "./route-attributes.ts";

/**
 * The state a run's routing reads of a view, and a model building a Flow is
 * shown: the view's own `context`, and the name of every node it offers an
 * action on. A name is the node's shown attributes that say which node it is
 * (`environmentRouteAttributes`). Hidden nodes, secret values, refs and
 * attributes the model is not shown are never in it, and each value is
 * screened as the view's are. A field with nothing to say is left out, since
 * absent is itself a state a route tests.
 */
export function environmentRouteState(rules: Pick<EnvironmentNodeRules, "attributes" | "identity">, view: EnvironmentView): JsonObject {
  const state: JsonObject = {};
  const context = Object.entries(view.context ?? {}).map(([name, value]): [string, string] => [spaced(screenedEnvironmentViewText(name)), spaced(screenedEnvironmentViewText(value))]);
  if (context.length > 0) state.context = Object.fromEntries(context);
  const attributes = environmentRouteAttributes(rules);
  const names = new Set<string>();
  const visit = (node: EnvironmentNode): void => {
    if (node.hidden === true) return;
    const name = (node.actions ?? []).length > 0 ? nameOf(node, attributes) : "";
    if (name) names.add(name);
    for (const child of node.children ?? []) visit(child);
  };
  for (const node of view.nodes) visit(node);
  if (names.size > 0) state.controls = [...names].join(ENVIRONMENT_ROUTE_LIST_SEPARATOR);
  return { view: state };
}

function nameOf(node: EnvironmentNode, attributes: readonly string[]): string {
  const secret = new Set(node.secret ?? []);
  return attributes.flatMap((name) => {
    const value = secret.has(name) || !Object.hasOwn(node.attributes, name) ? undefined : node.attributes[name];
    const text = value === undefined ? "" : spaced(textOf(screenedEnvironmentViewValue(value)));
    return text ? [text] : [];
  }).join(" ");
}

function textOf(value: EnvironmentNodeAttributeValue): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value !== "object") return String(value);
  return JSON.stringify(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1)));
}

function spaced(text: string): string {
  return text.replace(/[\s\p{Cc}]+/gu, " ").trim();
}
