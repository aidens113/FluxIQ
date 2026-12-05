import { automationStudioFlowDraftStepIsProposable, type AutomationStudioFlowDraftStep } from "../../flow-authoring/draft/index.ts";
import type { AutomationStudioLlmEvidenceLoopInput } from "../loop-configuration.ts";
import type { AutomationStudioLlmEvidenceStallRedirectInput } from "./stall-redirect.ts";

/** Snapshot of the authoring facts the no-progress redirect needs, read from the draft and the loop's configuration. */
export function automationStudioLlmEvidenceRedirectFacts(input: {
  config: AutomationStudioLlmEvidenceLoopInput;
  steps: readonly AutomationStudioFlowDraftStep[];
  completionAttempts: number;
  canComplete: boolean;
}): Omit<AutomationStudioLlmEvidenceStallRedirectInput, "stepsWithoutProgress" | "repeatingToolIds" | "lastIssueCodes"> {
  const { config, steps } = input;
  return {
    proposableSteps: steps.filter((step) => step.disposition === "kept" && automationStudioFlowDraftStepIsProposable(step)).length,
    completionAttempts: input.completionAttempts,
    canComplete: input.canComplete,
    actsMissing: config.draft ? config.draft.actsMissing?.(steps) : undefined,
    acts: config.draft ? config.draft.acts?.(steps) : undefined
  };
}
