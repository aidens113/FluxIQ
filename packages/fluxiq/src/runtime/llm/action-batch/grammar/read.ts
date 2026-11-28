import type { AutomationStudioLlmEvidenceLoopDecision } from "../../evidence-loop/index.ts";

type Call = Extract<AutomationStudioLlmEvidenceLoopDecision, { kind: "tool_call" }>;

/** Exact call members only: no nested decisions, per-member usage or duplicate IDs. */
export function automationStudioLlmActionBatchRead(value: unknown, read: (item: unknown) => AutomationStudioLlmEvidenceLoopDecision | undefined): Call[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const calls: Call[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item) || item.kind !== "tool_call" || Object.hasOwn(item, "usage")) return undefined;
    const call = read(item);
    if (call?.kind !== "tool_call" || ids.has(call.callId)) return undefined;
    ids.add(call.callId);
    calls.push(call);
  }
  return calls;
}
