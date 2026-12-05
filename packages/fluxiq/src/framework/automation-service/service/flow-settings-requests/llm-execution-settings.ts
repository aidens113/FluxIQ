// Flow metadata may pin the live LLM provider and model. Reject anything but a
// supported pair, and refuse the per-request execution settings a Flow used to
// store: nothing that runs a model read them (the run's money is its purse, t1146;
// the session-key seam supplies the call limits), so a value a person could set
// there only misled them (t1149).

import { assertAutomationStudioLlmModelBinding } from "../../../../runtime/models/catalog/index.ts";

export function assertFlowLlmExecutionSettings(metadata: Record<string, unknown>): void {
  assertAutomationStudioLlmModelBinding(metadata.llmProvider, metadata.llmModel);
  if (metadata.llmExecutionSettings !== undefined) throw new Error("llmExecutionSettings is no longer a Flow setting: a run's limits come from its purse and Core's model setup.");
}
