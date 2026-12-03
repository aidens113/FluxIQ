import { screenEnvironmentText, withoutEnvironmentSecretValues, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentCoreCell } from "./core-cell.ts";

/**
 * Data that is no rows (a number, a text, an object) as a step hands it on:
 * every node in it as a row node Core wrote, and every other text, keys
 * included, withheld where it holds a value the model is not shown (`held`).
 * `code` is the result's own code, said where a text is withheld.
 */
export function environmentOtherData(rules: EnvironmentNodeRules, answered: JsonValue, held: EnvironmentHeldValues, code: string): JsonValue {
  return environmentCoreCell(rules, withoutEnvironmentSecretValues(answered), (text) => screenEnvironmentText(text, held, code));
}
