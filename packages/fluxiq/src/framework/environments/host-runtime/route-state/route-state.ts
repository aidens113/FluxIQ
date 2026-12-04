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
  // What is left to read, the next one last: a list rather than calls inside calls, so depth never matters.
  const left: EnvironmentNode[] = [];
  const add = (nodes: readonly EnvironmentNode[]): void => {
    for (let index = nodes.length - 1; index >= 0; index -= 1) left.push(nodes[index]!);
  };
  add(view.nodes);
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    if (node.hidden === true) continue;
    const name = (node.actions ?? []).length > 0 ? nameOf(node, attributes) : "";
    if (name) names.add(name);
    add(node.children ?? []);
  }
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
