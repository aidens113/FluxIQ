import { checkEnvironmentView, environmentViewWithoutSecrets, type Environment, type EnvironmentView, type EnvironmentViewIssue } from "@fluxiq/contracts/environment-nodes";

/**
 * Checks a view as it will leave the client, its secret values already
 * dropped (only their names are sent): the definition's own check (declared
 * actions only, one ref per node), plus that no attribute a node marks secret
 * is one the environment shows the model. Returns the issues, none when the
 * view may be sent. Issues name a node by its place in the view, never by its
 * ref.
 */
export function environmentClientViewIssues(environment: Environment, captured: EnvironmentView): readonly EnvironmentViewIssue[] {
  const view = environmentViewWithoutSecrets(captured);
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
