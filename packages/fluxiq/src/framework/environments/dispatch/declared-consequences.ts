import type { JsonObject } from "../../../core/index.ts";
import { isAutomationStudioActionConsequence, type AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";

/** What of a saved step travels with its dispatch. One object, since a dispatch's metadata loses a list with nothing in it, and a step that declared none is not one that declared nothing. */
const STEP = "environmentStep";

/** A dispatch's metadata for a step saved with `declared` consequences; none for a step that says none of its own. */
export function environmentStepMetadata(declared: readonly string[] | undefined): JsonObject | undefined {
  return declared === undefined ? undefined : { [STEP]: { consequences: [...declared] } };
}

/**
 * The consequences a saved step declares, from a dispatch's metadata
 * (`environmentStepMetadata`): what was asked of a person when the step was
 * saved, so the act may need nothing beyond them. `unreadable` where what it
 * declares is no list, or names a class Core does not know: the step is then
 * refused, as a live call that declares one is, and never taken for one that
 * lasts less than it said. Undefined where the step declares none of its own (a
 * recorded act), which the dispatcher then judges by the targets it was saved on.
 */
export function environmentDeclaredConsequences(metadata: JsonObject | undefined): AutomationStudioActionConsequence[] | "unreadable" | undefined {
  const step = metadata?.[STEP];
  if (step === undefined || step === null) return undefined;
  const declared = typeof step === "object" && !Array.isArray(step) ? step.consequences : undefined;
  return Array.isArray(declared) && declared.every(isAutomationStudioActionConsequence) ? declared : "unreadable";
}
