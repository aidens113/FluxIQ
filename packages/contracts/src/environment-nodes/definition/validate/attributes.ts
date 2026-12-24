import { ENVIRONMENT_NODE_MODEL_FORMATS, isEnvironmentNodeReference, type EnvironmentNodeAttributes } from "../../attributes/index.ts";
import { ENVIRONMENT_NODE_COMPARES } from "../../compare.ts";
import { EnvironmentDefinitionError } from "../error/index.ts";

/** Checks each attribute declaration and returns a frozen copy. */
export function validateEnvironmentAttributes(attributes: EnvironmentNodeAttributes): EnvironmentNodeAttributes {
  const out: EnvironmentNodeAttributes = {};
  for (const [name, declaration] of Object.entries(attributes)) {
    if (name === "") throw new EnvironmentDefinitionError("environment.invalid_attribute", "an attribute name is empty.");
    if (typeof declaration !== "object" || declaration === null) throw new EnvironmentDefinitionError("environment.invalid_attribute", `attribute ${name} is not a declaration object.`);
    const { weight, compare, showToModel, exposeToReasoner, modelFormat, state } = declaration;
    if (weight !== undefined && (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0)) {
      throw new EnvironmentDefinitionError("environment.invalid_weight", `attribute ${name} has weight ${String(weight)}; use a finite number of 0 or more.`);
    }
    if (compare !== undefined && !(ENVIRONMENT_NODE_COMPARES as readonly string[]).includes(compare)) {
      throw new EnvironmentDefinitionError("environment.invalid_compare", `attribute ${name} has compare ${String(compare)}; use one of ${ENVIRONMENT_NODE_COMPARES.join(", ")}.`);
    }
    if (showToModel !== undefined && typeof showToModel !== "boolean") {
      throw new EnvironmentDefinitionError("environment.invalid_attribute", `attribute ${name} has a showToModel that is not true or false.`);
    }
    if (exposeToReasoner !== undefined && typeof exposeToReasoner !== "boolean") {
      throw new EnvironmentDefinitionError("environment.invalid_attribute", `attribute ${name} has an exposeToReasoner that is not true or false.`);
    }
    if (modelFormat !== undefined && !(ENVIRONMENT_NODE_MODEL_FORMATS as readonly string[]).includes(modelFormat)) {
      throw new EnvironmentDefinitionError("environment.invalid_model_format", `attribute ${name} has modelFormat ${String(modelFormat)}; use one of ${ENVIRONMENT_NODE_MODEL_FORMATS.join(", ")}.`);
    }
    if (state !== undefined && state !== true && state !== "chosen") {
      throw new EnvironmentDefinitionError("environment.invalid_attribute", `attribute ${name} has state ${String(state)}; use true or "chosen".`);
    }
    if (state !== undefined && weight !== undefined && weight > 0) {
      throw new EnvironmentDefinitionError("environment.invalid_weight", `attribute ${name} is a state and has weight ${String(weight)}; a state never counts toward identity.`);
    }
    if (isEnvironmentNodeReference(declaration) && weight !== undefined && weight > 0) {
      throw new EnvironmentDefinitionError("environment.invalid_weight", `attribute ${name} refers to another node (modelFormat "node") and has weight ${String(weight)}; a reference never counts toward identity.`);
    }
    out[name] = Object.freeze({ ...declaration });
  }
  return out;
}
