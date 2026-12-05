import { EnvironmentDefinitionError } from "../error/index.ts";

const WHAT: Record<"attributes" | "identity" | "actions", string> = {
  attributes: "the attributes the nodes carry, each with its weight",
  identity: "how a node is told apart (idFrom, sameNodeAt, ambiguousWithin)",
  actions: "the actions the model may choose, each with a description and params"
};

/** Returns a required part of a definition, or refuses the definition in words that name the part. */
export function requireEnvironmentPart<T>(value: T | undefined, part: keyof typeof WHAT): T {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new EnvironmentDefinitionError(`environment.missing_${part}`, `${part} is missing or not an object; a definition must give ${WHAT[part]}.`);
  }
  return value;
}
