// Leaves out a non-lasting dismissal / interruption press whose only cause was a
// pruned `did_not_work` trigger that unexpectedly changed the view.
//
// **Why.** Paid run `run-mxbylnv0-e03775c1` failed step 4 (pruned as `did_not_work`
// because `effectApplied: false`), yet step 4 still transitioned the view and
// surfaced a covering layer that step 5 dismissed (`"No thanks"`). Keeping step 5
// in the Flow while pruning step 4 left `main.s4` targeting a layer that never
// existed after step 3, breaking offline proof four times.
import { automationStudioFlowDraftMark } from "./mark.ts";
import type { AutomationStudioFlowDraftStep } from "../step.ts";
import { automationStudioFlowDraftDeclaresLasting } from "../verify-only.ts";

/**
 * Marks `dead_end` on a framework-kept non-lasting dismissal / interruption step
 * whose immediately preceding kept-less trigger step failed (`did_not_work` or
 * `effectApplied === false`) while changing the state to the dismissal's `stateBefore`.
 */
export function automationStudioFlowDraftMarkOrphanedDismissals(
  ordered: readonly AutomationStudioFlowDraftStep[],
  framework: ReadonlySet<AutomationStudioFlowDraftStep>
): void {
  for (let index = 0; index < ordered.length; index += 1) {
    const step = ordered[index]!;
    if (!isOrphanCandidate(step, framework)) continue;
    if (precedingFailedTrigger(ordered, index, step.stateBefore) === undefined) continue;
    automationStudioFlowDraftMark(step, "dead_end");
  }
}

function isOrphanCandidate(
  step: AutomationStudioFlowDraftStep,
  framework: ReadonlySet<AutomationStudioFlowDraftStep>
): boolean {
  if (step.callId === "initial.core.run_node" || step.callId?.startsWith("initial.") === true) return false;
  if (!framework.has(step) || step.disposition !== "kept" || step.effect !== "mutate") return false;
  if ((step.acts?.length ?? 0) > 0 || step.toggle !== undefined || step.written === true || step.tookOffer === true) return false;
  const consequences = step.ranWith && "consequences" in step.ranWith ? step.ranWith.consequences : step.input.consequences;
  if (automationStudioFlowDraftDeclaresLasting(consequences)) return false;
  if (step.interruption === true) return true;
  return step.control !== undefined && step.changed !== undefined && step.changed.length > 0 && step.changed.every((entry) => entry.how === "went");
}

function precedingFailedTrigger(
  ordered: readonly AutomationStudioFlowDraftStep[],
  beforeIndex: number,
  stateBefore: string | undefined
): AutomationStudioFlowDraftStep | undefined {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const prior = ordered[index]!;
    if (prior.disposition === "kept") return undefined;
    const failed = prior.drafted === "did_not_work" || prior.effectApplied === false;
    if (!failed) continue;
    if (prior.stateAfter === undefined || prior.stateAfter === prior.stateBefore) continue;
    if (stateBefore !== undefined && prior.stateAfter !== stateBefore) continue;
    return prior;
  }
  return undefined;
}
