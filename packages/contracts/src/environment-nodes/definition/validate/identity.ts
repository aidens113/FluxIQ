import { isEnvironmentNodeReference, type EnvironmentNodeAttributes } from "../../attributes/index.ts";
import type { EnvironmentNodeIdentity } from "../../identity/index.ts";
import { EnvironmentDefinitionError } from "../error/index.ts";

/** Checks the identity against the declared attributes and returns a frozen copy. */
export function validateEnvironmentIdentity(identity: EnvironmentNodeIdentity, attributes: EnvironmentNodeAttributes): EnvironmentNodeIdentity {
  if (!Array.isArray(identity.idFrom) || identity.idFrom.length === 0) {
    throw new EnvironmentDefinitionError("environment.empty_id_from", "identity.idFrom must name at least one attribute.");
  }
  for (const name of identity.idFrom) {
    if (!Object.hasOwn(attributes, name)) {
      throw new EnvironmentDefinitionError("environment.undeclared_id_attribute", `identity.idFrom names ${String(name)}, which is not in attributes.`);
    }
    if (attributes[name]?.state !== undefined) {
      throw new EnvironmentDefinitionError("environment.invalid_attribute", `identity.idFrom names ${String(name)}, which is a state; a state never makes an id.`);
    }
    if (isEnvironmentNodeReference(attributes[name])) {
      throw new EnvironmentDefinitionError("environment.invalid_attribute", `identity.idFrom names ${String(name)}, which refers to another node (modelFormat "node"); a reference never makes an id.`);
    }
  }
  for (const key of ["sameNodeAt", "ambiguousWithin"] as const) {
    const value = identity[key];
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new EnvironmentDefinitionError("environment.invalid_threshold", `identity.${key} is ${String(value)}; use a number from 0 to 1.`);
    }
  }
  return Object.freeze({ ...identity, idFrom: Object.freeze([...identity.idFrom]) });
}
