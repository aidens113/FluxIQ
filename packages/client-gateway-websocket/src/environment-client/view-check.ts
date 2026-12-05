import { checkEnvironmentView, environmentViewWithoutSecrets, type Environment, type EnvironmentView, type EnvironmentViewIssue } from "@fluxiq/contracts/environment-nodes";

/**
 * Checks a view as it will leave the client, its secret values already
 * dropped (only their names are sent), by the definition's own check:
 * declared actions only, a secret name without a value, one ref per node.
 * A node may mark secret any attribute, one the environment shows the model
 * included (default `showToModel: true`): `environmentViewWithoutSecrets`
 * drops its value before leaving the client and Core never shows it to
 * the model, for that node only. Returns the issues, none when the view may
 * be sent. Issues name a node by its place in the view, never by its ref.
 */
export function environmentClientViewIssues(environment: Environment, captured: EnvironmentView): readonly EnvironmentViewIssue[] {
  const checked = checkEnvironmentView(environment, environmentViewWithoutSecrets(captured));
  return checked.ok ? [] : checked.issues;
}
