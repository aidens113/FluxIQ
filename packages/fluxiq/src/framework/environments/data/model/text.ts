import { screenEnvironmentText, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";

const WITHHELD = "environment.value_withheld";

/**
 * A client's own text in data as a model may read it: the one screen a cell's
 * text, a column's label, and a name a call was read by all pass. It is the
 * view's own (credential and card shapes), and the one for values the model is
 * not shown (`held`).
 */
export function environmentDataText(text: string, held: EnvironmentHeldValues): string {
  return screenedEnvironmentViewText(screenEnvironmentText(text, held, WITHHELD));
}
