import { isEnvironmentNodeReference, type Environment } from "@fluxiq/contracts/environment-nodes";

/**
 * Whether a model may read a declared attribute's value in data. A node
 * reference is not one: its value is a client's ref, and a node in data stands
 * in no view whose id could take its place.
 */
export function environmentDataAttributeShown(environment: Environment, name: string): boolean {
  if (!Object.hasOwn(environment.attributes, name)) return false;
  const declared = environment.attributes[name];
  return declared !== undefined && declared.showToModel !== false && !isEnvironmentNodeReference(declared);
}
