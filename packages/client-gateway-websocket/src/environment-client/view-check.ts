import { checkEnvironmentView, type Environment, type EnvironmentView, type EnvironmentViewIssue } from "@fluxiq/contracts/environment-nodes";

/**
 * Checks a view before it leaves the client: the definition's own check
 * (declared actions only, secrets on the node, one ref per node), plus that no
 * attribute a node marks secret is one the environment shows the model.
 * Returns the issues, none when the view may be sent.
 */
export function environmentClientViewIssues(environment: Environment, view: EnvironmentView): readonly EnvironmentViewIssue[] {
  const checked = checkEnvironmentView(environment, view);
  const issues: EnvironmentViewIssue[] = checked.ok ? [] : [...checked.issues];
  const visit = (node: EnvironmentView["nodes"][number], path: string): void => {
    for (const name of node.secret ?? []) {
      if (environment.attributes[name]?.showToModel === true) {
        issues.push({ path: `${path}.secret`, code: "environment_client.secret_shown", message: `"${name}" is marked secret on the node but ${environment.id} shows it to the model.` });
      }
    }
    node.children?.forEach((child, index) => visit(child, `${path}.children[${index}]`));
  };
  view.nodes.forEach((node, index) => visit(node, `nodes[${index}]`));
  return issues;
}
