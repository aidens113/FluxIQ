import { ENVIRONMENT_TEXT_WITHHELD_SENTENCE } from "@fluxiq/contracts/environment-nodes";

/** Why a value was withheld: shaped like a record Core did not write exactly, or repeating a value the model is not shown. */
export type EnvironmentWithheldCode = "environment.record_withheld" | "environment.value_withheld";

/** What stands in a withheld value's place: one fixed sentence and its code, naming nothing of what it replaced. */
export function environmentWithheld(code: EnvironmentWithheldCode): string {
  return `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (${code})`;
}
