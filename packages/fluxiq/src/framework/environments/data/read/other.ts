import { withoutEnvironmentSecretValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentCoreCell } from "./core-cell.ts";

/**
 * Data that is no rows (a number, a text, an object) as a step hands it on: what
 * the client answered, with every node in it as a row node Core wrote and no
 * value of an attribute its node marks secret. Every text, key and number stands
 * as it was answered: a step's output is never searched for values.
 */
export function environmentOtherData(rules: EnvironmentNodeRules, answered: JsonValue): JsonValue {
  return environmentCoreCell(rules, withoutEnvironmentSecretValues(answered));
}
