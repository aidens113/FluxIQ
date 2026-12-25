import type { GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { compilePlainEnglishGoal } from "./parse-english-goal.ts";

export type GrammarGoalCompileInput = {
  readonly goal: string;
  readonly goalHash?: string;
  readonly inputValues?: Readonly<Record<string, JsonValue>>;
};

/**
 * Unified deterministic zero-LLM compiler entry delegating directly to
 * `compilePlainEnglishGoal` so there is one single source of truth and
 * ambiguous phrasing (such as `"in page order"`) never miscompiles to
 * `purchase_item` and always reaches the optional external translator.
 */
export function compileGoalWithGrammar(input: GrammarGoalCompileInput): GoalSpec | undefined {
  const result = compilePlainEnglishGoal({
    text: input.goal,
    ...(input.inputValues !== undefined ? { inputValues: input.inputValues } : {}),
    ...(input.goalHash !== undefined ? { goalHash: input.goalHash } : {})
  });
  return result.ok ? result.goal : undefined;
}
