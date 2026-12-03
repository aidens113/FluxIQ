import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";

/** The refusal of a node that is no longer the one shown under its id, with the view as it now stands, whose ids the model may name next. */
export function environmentChangedRefusal(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, view: EnvironmentView, path: string, id: string): AutomationStudioLlmEvidenceToolExecutionResult {
  const rendering = context.views.present(scope, view);
  return environmentRefusal("environment.node.changed", `Node ${id} has changed since it was shown. Nothing was done; here is the ${context.environment.words.view} as it stands now.`, { parameter: path, view: rendering.text, settled: rendering.settled });
}
