import type { AutomationStudioLlmPageChannel } from "./channel.ts";
import type { AutomationStudioLlmPageChannelDeclaration } from "./declaration.ts";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../action-permission-requests/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../evidence-loop/index.ts";

type PageLoop = {
  tools: readonly unknown[];
  observedStateKeys?: readonly string[] | undefined;
  executeTool(input: { callId: string; toolId: string; value: JsonObject; signal?: AbortSignal; permission?: AutomationStudioActionPermissionCheck }): Promise<JsonValue | AutomationStudioLlmEvidenceToolExecutionResult>;
};

const MEMBER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;

/** @deprecated Declare observedStateKeys instead. Legacy channels now carry the latest whole target view. */
export function automationStudioLlmPageChannelBinding<L extends PageLoop>(
  loop: L,
  declared: AutomationStudioLlmPageChannelDeclaration | undefined,
  _context: { projectId: string; flowId: string }
): L & { pageChannel?: AutomationStudioLlmPageChannel; observedStateKeys?: readonly string[] | undefined } {
  if (!declared) return loop;
  if (typeof declared.member !== "string" || !MEMBER.test(declared.member)) throw new Error("Automation Studio page channel member is invalid.");
  // budgetChars and fullPage remain accepted for source compatibility. Neither changes delivery or offers a tool.
  return { ...loop, observedStateKeys: [...new Set([...(loop.observedStateKeys ?? []), declared.member])] };
}
