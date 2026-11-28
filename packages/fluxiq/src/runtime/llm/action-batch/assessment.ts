import type { AutomationStudioActionAssessmentScope } from "../../action-permission-requests/assessment-observation/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../evidence-loop/index.ts";

/** A completed primary host assessment proves a mixed/mutating tool's permission boundary. */
export function automationStudioLlmActionBatchAssessment(callId: string, tool: AutomationStudioLlmEvidenceTool): {
  scope: AutomationStudioActionAssessmentScope;
  stop(actualMutation: boolean): "permission_required" | "permission_unavailable" | undefined;
} {
  const pending = new Map<object, boolean>();
  let primary = false;
  let boundary = false;
  let invalid = false;
  return {
    scope: { observe(event) {
      if (event.kind === "started") {
        invalid ||= pending.has(event.identity);
        pending.set(event.identity, event.source?.kind === "exploration_step" && event.source.id === tool.toolId && event.source.ref === callId);
      } else {
        if (!pending.has(event.identity)) invalid = true;
        if (pending.get(event.identity) && event.value.permitted) primary = true;
        pending.delete(event.identity);
        boundary ||= !event.value.permitted || event.value.effect.effectClass === "commit" || event.value.effect.permissionConsequences.length > 0;
      }
    } },
    stop(actualMutation) {
      if (boundary) return "permission_required";
      if (invalid || pending.size > 0 || ((actualMutation || tool.effect !== "observe" || tool.perCallEffect === true) && !primary)) return "permission_unavailable";
      return undefined;
    }
  };
}
