import { withoutEnvironmentSecretValues, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { screenEnvironmentClientAnswer } from "../../client-text/index.ts";
import { environmentCoreCell } from "./core-cell.ts";

/**
 * Data that is no rows (a number, a text, an object) as a step hands it on:
 * every node in it as a row node Core wrote, and every other text, keys
 * included, through the one screen of a client's own text
 * (`screenEnvironmentClientAnswer`), all of them in one pass. `held` is what the
 * model is not shown, and `code` the result's own code.
 */
export function environmentOtherData(rules: EnvironmentNodeRules, answered: JsonValue, held: EnvironmentHeldValues, code: string): JsonValue {
  const value = withoutEnvironmentSecretValues(answered);
  const texts = new Set<string>();
  environmentCoreCell(rules, value, (text) => {
    texts.add(text);
    return text;
  });
  const said = [...texts];
  const read = screenEnvironmentClientAnswer({ data: said }, held, code).data;
  const screened = new Map(said.map((text, at) => [text, read[at]!]));
  return environmentCoreCell(rules, value, (text) => screened.get(text) ?? text);
}
