import { checkEnvironmentView, environmentViewWithoutSecrets, type Environment, type EnvironmentView, type EnvironmentViewIssue } from "@fluxiq/contracts/environment-nodes";

/** A list of nodes being read, where it stands in the view, and which of its nodes is next. */
type Open = { nodes: EnvironmentView["nodes"]; at: string; next: number };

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
  // The lists still open, outermost first: a list rather than calls inside calls, so depth never matters.
  const open: Open[] = [{ nodes: view.nodes, at: "nodes", next: 0 }];
  for (let list = open.at(-1); list !== undefined; list = open.at(-1)) {
    const node = list.nodes[list.next];
    if (node === undefined) {
      open.pop();
      continue;
    }
    const path = `${list.at}[${list.next}]`;
    list.next += 1;
    for (const name of node.secret ?? []) {
      if (environment.attributes[name]?.showToModel === true) {
        issues.push({ path: `${path}.secret`, code: "environment_client.secret_shown", message: `"${name}" is marked secret on the node but ${environment.id} shows it to the model.` });
      }
    }
    open.push({ nodes: node.children ?? [], at: `${path}.children`, next: 0 });
  }
  return issues;
}
