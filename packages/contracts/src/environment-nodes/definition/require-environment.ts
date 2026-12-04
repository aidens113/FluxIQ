import type { Environment } from "./environment.ts";
import { EnvironmentDefinitionError } from "./error/index.ts";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

/** The parts `defineEnvironment` always returns, each with the check that says it is there. */
const PARTS: readonly (readonly [string, (value: unknown) => boolean])[] = [
  ["id", isText],
  ["title", isText],
  ["runtime", isText],
  ["attributes", isObject],
  ["identity", isObject],
  ["actions", isObject],
  ["recording", isObject],
  ["result", (value) => typeof value === "function"],
  ["guidance", (value) => isObject(value) && isText(value.instructions)],
  ["words", isObject]
];

/**
 * Returns `value` when it is an environment made by `defineEnvironment`. Otherwise refuses it
 * with `environment.not_defined`, naming `caller` and every part that is missing or wrong.
 */
export function requireEnvironment(value: unknown, caller: string): Environment {
  if (!isObject(value)) {
    throw new EnvironmentDefinitionError("environment.not_defined", `${caller} needs an environment made with defineEnvironment, but it was given ${value === null ? "null" : Array.isArray(value) ? "an array" : typeof value}. Make the environment with defineEnvironment({ id, title, runtime, attributes, identity, actions, guidance }) and pass what it returns.`);
  }
  const bad = PARTS.filter(([name, ok]) => !ok(value[name])).map(([name]) => name);
  if (bad.length > 0) {
    throw new EnvironmentDefinitionError("environment.not_defined", `${caller} needs an environment made with defineEnvironment, but this object is not one: its ${bad.join(", ")} ${bad.length === 1 ? "is" : "are"} missing or wrong. Make the environment with defineEnvironment({ id, title, runtime, attributes, identity, actions, guidance }) and pass what it returns, not a plain object.`);
  }
  return value as unknown as Environment;
}
