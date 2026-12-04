import { modelViewAllowance } from "../../../model-presentation/index.ts";

/**
 * The words a refusal quotes back to the model, as it wrote them, as a JSON string: whole while they fit the
 * model-view allowance (`runtime/model-presentation/view-allowance.ts`), and past it a leading part with a plain
 * note of what was left out. No count of characters decides it (t1131 finding 16).
 */
export function scriptStatementQuoted(words: string): string {
  return JSON.stringify(modelViewAllowance().text(words));
}
