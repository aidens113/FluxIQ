import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentValueWords } from "../model/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";

type Account = NonNullable<NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>["conditions"]>;

/**
 * What each condition did, as the draft statement's `conditions`: how many items
 * it held of and turned down, counted from the rows themselves, and the values
 * the client said it read on the kept ones, without any the model may not read.
 * Undefined for a read that applied none.
 */
export function environmentConditionAccount(environment: Environment, data: EnvironmentReadData, held: EnvironmentHeldValues): Account | undefined {
  const conditions = data.conditions;
  if (!conditions) return undefined;
  const applied = data.rows.length + conditions.leftOut.length;
  return conditions.tested.map((condition, place) => {
    const rejected = conditions.leftOut.filter((entry) => entry.failed.includes(place)).length;
    return { kept: applied - rejected, rejected, keptValues: condition.keptValues.flatMap((value) => environmentValueWords(environment, value, held) ?? []) };
  });
}
