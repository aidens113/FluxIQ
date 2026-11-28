import type {
  automationStudioLlmEvidenceHandleAnsweredRequest,
  automationStudioLlmEvidenceHandleRefusedRepeat,
  automationStudioLlmEvidenceLoopCaught,
  automationStudioLlmEvidenceLoopCheck
} from "../decision-handlers/index.ts";
import type { automationStudioLlmEvidenceLoopFailure } from "../evidence-loop/index.ts";
import type { automationStudioLlmEvidenceViewGroups } from "../decision-context/index.ts";

/** Private policy ports supplied by the owning loop, never a model or domain binding. */
export type AutomationStudioLlmActionBatchControls = {
  answered: typeof automationStudioLlmEvidenceHandleAnsweredRequest;
  refused: typeof automationStudioLlmEvidenceHandleRefusedRepeat;
  caught: typeof automationStudioLlmEvidenceLoopCaught;
  check: typeof automationStudioLlmEvidenceLoopCheck;
  failure: typeof automationStudioLlmEvidenceLoopFailure;
  viewGroups: typeof automationStudioLlmEvidenceViewGroups;
};
