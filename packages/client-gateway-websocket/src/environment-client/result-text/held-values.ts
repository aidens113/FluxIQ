import { environmentHeldValues, type Environment, type EnvironmentHeldValues, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * The values a result's words must never repeat, from the screens this client
 * captured (before their secret values were dropped): every value a node marks
 * secret, and every value of an attribute the environment does not show to the
 * model. Values the model is shown are not held, so words about what it can see
 * pass unchanged.
 */
export function environmentClientHeldValues(environment: Environment, views: readonly (EnvironmentView | undefined)[]): EnvironmentHeldValues {
  const values: unknown[] = [];
  const visit = (node: EnvironmentNode): void => {
    const secret = new Set(Array.isArray(node.secret) ? node.secret : []);
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      if (secret.has(name) || environment.attributes[name]?.showToModel !== true) values.push(value);
    }
    for (const child of node.children ?? []) visit(child);
  };
  for (const view of views) for (const node of view?.nodes ?? []) visit(node);
  return environmentHeldValues(values);
}
