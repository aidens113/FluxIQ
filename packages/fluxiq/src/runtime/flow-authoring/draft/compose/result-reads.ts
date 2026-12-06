// Which of the reads that worked are the Flow's result.
//
// **Why.** A build reads many lists on the way -- a list looked at, then filtered, then the one that
// was asked for -- and only the read of the asked table is the result (D16). The model's own word wins:
// a read it marked `result` is the result. Otherwise the last read the caller says is the asked table,
// or the last read when the caller names none, is chosen, together with every other read of the same
// list (the host's `reads` code), because one list read in several steps is still one result. The rest
// are `not_the_result`. Run again after every append, so a later, better read moves the result and the
// earlier pick goes back out.
import type { AutomationStudioFlowDraftStep } from "../step.ts";

/** The reads, out of `candidates` (reads that worked, in run order), that make the Flow's result. */
export function automationStudioFlowDraftResultReads(
  candidates: readonly AutomationStudioFlowDraftStep[],
  isAskedTable?: (step: AutomationStudioFlowDraftStep) => boolean
): AutomationStudioFlowDraftStep[] {
  if (candidates.length === 0) return [];
  const named = candidates.filter((step) => step.result === true);
  if (named.length > 0) {
    const anchors = named.filter((step) => step.routing === undefined);
    return candidates.filter((step) => step.result === true || anchors.some((anchor) => sharesDatasetRead(anchor, step)));
  }
  const asked = isAskedTable ? candidates.filter((step) => isAskedTable(step)) : [];
  const chosen = (asked.length > 0 ? asked : candidates).at(-1)!;
  return candidates.filter((step) => step === chosen || sharesDatasetRead(chosen, step));
}

function sharesDatasetRead(anchor: AutomationStudioFlowDraftStep, step: AutomationStudioFlowDraftStep): boolean {
  if (anchor.reads !== undefined && step.reads === anchor.reads) return true;
  const anchorDataset = datasetIdOf(anchor);
  return anchorDataset !== undefined && anchorDataset === datasetIdOf(step);
}

function datasetIdOf(step: AutomationStudioFlowDraftStep): string | undefined {
  const input = step.input as Record<string, unknown> | undefined;
  const params = input?.parameters && typeof input.parameters === "object" && !Array.isArray(input.parameters)
    ? (input.parameters as Record<string, unknown>)
    : undefined;
  const recordOutput = (params?.recordOutput && typeof params.recordOutput === "object" && !Array.isArray(params.recordOutput)
    ? params.recordOutput
    : input?.recordOutput && typeof input.recordOutput === "object" && !Array.isArray(input.recordOutput)
      ? input.recordOutput
      : undefined) as Record<string, unknown> | undefined;
  const datasetId = recordOutput?.datasetId;
  return typeof datasetId === "string" && datasetId.trim() ? datasetId.trim() : undefined;
}
