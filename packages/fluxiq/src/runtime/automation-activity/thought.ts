import type { ClientGatewayActivityPhase } from "@fluxiq/contracts/client-gateway";
import { emitAutomationStudioActivity } from "../activity/index.ts";
import { automationStudioActivityReasonText } from "./wording/index.ts";

/**
 * Says one human message: `title` is its compatible action label and fallback,
 * and `text` is the model's explanation where there is one, held to `max` characters
 * (`wording/reason-text.ts`). Nothing is said when the text is empty: a
 * thought with no reason is only the action, which the tool rows already say.
 */
export function emitAutomationStudioActivityThought(input: {
  phase: ClientGatewayActivityPhase;
  title: string;
  text: unknown;
  status?: "started" | "succeeded" | "failed";
  ref?: string | undefined;
  max?: number;
}): void {
  const text = automationStudioActivityReasonText(input.text, input.max);
  if (!text) return;
  emitAutomationStudioActivity({
    phase: input.phase,
    label: input.title,
    detail: { kind: "thought", title: input.title, text, status: input.status ?? "succeeded", ...(input.ref ? { ref: input.ref } : {}) }
  });
}
