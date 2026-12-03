// Whether a saved Flow acts through the runtime's client at all: any step it proposes that the runtime runs against its
// target (`runsNodes.runnable`). A Flow of data processing alone needs none, so it runs with no client connected. A runtime
// that does not say which nodes it runs may run any of them.

import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../../../../../runtime/llm/index.ts";

export function automationStudioAnswerFirstStepsNeedClient(steps: readonly AutomationStudioFlowDraftStep[], binding: Pick<AutomationStudioLlmEvidenceRuntimeBinding, "runsNodes"> | undefined): boolean {
  const runnable = binding?.runsNodes?.runnable;
  return steps.some((step) => automationStudioFlowDraftStepIsProposed(step) && (runnable === undefined || runnable.includes(step.actionId)));
}
