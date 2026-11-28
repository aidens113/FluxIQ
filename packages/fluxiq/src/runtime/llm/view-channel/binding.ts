import type { AutomationStudioLlmPageChannel } from "./channel.ts";
import type { AutomationStudioLlmPageChannelDeclaration } from "./declaration.ts";

const MEMBER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;

/** @deprecated Declare observedStateKeys instead. Legacy channels now carry the latest whole target view. */
export function automationStudioLlmPageChannelBinding<L extends { tools: readonly unknown[]; observedStateKeys?: readonly string[] }>(
  loop: L,
  declared: AutomationStudioLlmPageChannelDeclaration | undefined,
  _context: { projectId: string; flowId: string }
): L & { pageChannel?: AutomationStudioLlmPageChannel; observedStateKeys?: readonly string[] } {
  if (!declared) return loop;
  if (typeof declared.member !== "string" || !MEMBER.test(declared.member)) throw new Error("Automation Studio page channel member is invalid.");
  // budgetChars and fullPage remain accepted for source compatibility. Neither changes delivery or offers a tool.
  return { ...loop, observedStateKeys: [...new Set([...(loop.observedStateKeys ?? []), declared.member])] };
}
