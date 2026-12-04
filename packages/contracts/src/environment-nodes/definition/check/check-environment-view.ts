import type { EnvironmentNode } from "../../node/index.ts";
import type { EnvironmentView } from "../../view.ts";
import type { Environment } from "../environment.ts";
import type { EnvironmentViewIssue } from "./issue.ts";
import type { EnvironmentViewCheck } from "./result.ts";

/**
 * Checks a client's view against the definition: node actions it declares, no
 * value sent for an attribute the node marks secret (the name says a value was
 * withheld; the value itself never leaves the client), and one ref per node.
 * An issue names a node by its place in the view, never by its ref, because
 * an issue's message can reach the model.
 */
export function checkEnvironmentView(environment: Environment, view: EnvironmentView): EnvironmentViewCheck {
  const issues: EnvironmentViewIssue[] = [];
  const firstAt = new Map<string, string>();
  // Each node with the place it sits at, in view order; a list of what is left to visit, so depth never matters.
  const left: { node: EnvironmentNode; path: string }[] = view.nodes.map((node, index) => ({ node, path: `nodes[${index}]` })).reverse();
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    const { node, path } = at;
    const first = firstAt.get(node.ref);
    if (first === undefined) firstAt.set(node.ref, path);
    else issues.push({ path, code: "environment.duplicate_ref", message: `this node has the same ref as the node at ${first}.` });
    for (const action of node.actions ?? []) {
      if (!Object.hasOwn(environment.actions, action)) {
        issues.push({ path: `${path}.actions`, code: "environment.undeclared_node_action", message: `the node lists action "${action}", which ${environment.id} does not declare.` });
      }
    }
    const secret: unknown = node.secret;
    if (secret !== undefined && !Array.isArray(secret)) {
      issues.push({ path: `${path}.secret`, code: "environment.secret_not_a_list", message: "the node's secret must be a list of attribute names." });
    }
    for (const name of Array.isArray(secret) ? (secret as readonly string[]) : []) {
      if (Object.hasOwn(node.attributes, name)) {
        issues.push({ path: `${path}.secret`, code: "environment.secret_value_sent", message: `"${name}" is marked secret, so its value must be left out of the view; only its name is sent.` });
      }
    }
    const children = node.children ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) left.push({ node: children[index]!, path: `${path}.children[${index}]` });
  }
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
