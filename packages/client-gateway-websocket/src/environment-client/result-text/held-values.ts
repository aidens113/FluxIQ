import { environmentHeldValues, type EnvironmentHeldValues, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/**
 * The secrets a result's words must never repeat: every value a node marks
 * secret on the screens this client captured (before those values were dropped),
 * and `given`, what a person gave as a secret input of the act
 * (`./secret-inputs.ts`). A value the environment only does not show the model is
 * no secret, and is never searched for.
 */
export function environmentClientHeldValues(views: readonly (EnvironmentView | undefined)[], given: readonly unknown[] = []): EnvironmentHeldValues {
  const values: unknown[] = [...given];
  // What is left to read, in any order: a list rather than calls inside calls, so depth never matters.
  const left: EnvironmentNode[] = views.flatMap((view) => view?.nodes ?? []);
  for (let node = left.pop(); node !== undefined; node = left.pop()) {
    const secret = new Set(Array.isArray(node.secret) ? node.secret : []);
    for (const [name, value] of Object.entries(node.attributes ?? {})) if (secret.has(name)) values.push(value);
    for (const child of node.children ?? []) left.push(child);
  }
  return environmentHeldValues(values);
}
