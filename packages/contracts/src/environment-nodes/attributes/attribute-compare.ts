import type { EnvironmentNodeCompare } from "../compare.ts";
import type { EnvironmentNodeAttributeValue } from "../node/index.ts";
import type { EnvironmentNodeAttributeDeclaration } from "./declaration.ts";
import { inferEnvironmentNodeCompare } from "./infer-compare.ts";

/** The comparison for one attribute: the declared one, else the one its value implies. */
export function environmentNodeAttributeCompare(
  declaration: EnvironmentNodeAttributeDeclaration | undefined,
  value: EnvironmentNodeAttributeValue
): EnvironmentNodeCompare {
  return declaration?.compare ?? inferEnvironmentNodeCompare(value);
}
