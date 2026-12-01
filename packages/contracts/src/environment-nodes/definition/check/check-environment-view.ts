import type { EnvironmentNode } from "../../node/index.ts";
import type { EnvironmentView } from "../../view.ts";
import type { Environment } from "../environment.ts";
import type { EnvironmentViewIssue } from "./issue.ts";
import type { EnvironmentViewCheck } from "./result.ts";

/** Checks a client's view against the definition: node actions it declares, secrets that are on the node, and one ref per node. */
export function checkEnvironmentView(environment: Environment, view: EnvironmentView): EnvironmentViewCheck {
  const issues: EnvironmentViewIssue[] = [];
  const refs = new Set<string>();
  const visit = (node: EnvironmentNode, path: string): void => {
    if (refs.has(node.ref)) issues.push({ path, code: "environment.duplicate_ref", message: `ref "${node.ref}" is used by more than one node.` });
    refs.add(node.ref);
    for (const action of node.actions ?? []) {
      if (!Object.hasOwn(environment.actions, action)) {
        issues.push({ path: `${path}.actions`, code: "environment.undeclared_node_action", message: `the node lists action "${action}", which ${environment.id} does not declare.` });
      }
    }
    for (const name of node.secret ?? []) {
      if (!Object.hasOwn(node.attributes, name)) {
        issues.push({ path: `${path}.secret`, code: "environment.secret_not_on_node", message: `"${name}" is marked secret but the node has no such attribute.` });
      }
    }
    node.children?.forEach((child, index) => visit(child, `${path}.children[${index}]`));
  };
  view.nodes.forEach((node, index) => visit(node, `nodes[${index}]`));
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}
