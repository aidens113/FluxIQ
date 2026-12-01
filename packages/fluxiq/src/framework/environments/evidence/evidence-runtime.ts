import { CORE_SHOW_MORE_TOOL_ID } from "../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceRuntimeBinding } from "../../../runtime/llm/index.ts";
import { environmentClientSession, environmentViewDigest } from "../views/index.ts";
import type { EnvironmentCallContext } from "./call-context.ts";
import { resolveEnvironmentPlanParameters } from "./plan-parameters.ts";
import { environmentRefusal } from "./refusal.ts";
import { runEnvironmentNodeCall } from "./run-node/index.ts";
import { environmentShowMoreTool, runEnvironmentShowMore } from "./show-more/index.ts";

/**
 * The environment as Core's evidence loop sees it. Its actions are nodes of
 * the library (`runsNodes.runnable`, one `<environment>.<action>` per action),
 * which the model runs through Core's own `core.run_node`, the same path the
 * web's actions take, so drafting, written steps and replay are one path for
 * every client. Its one tool of its own is `core.show_more`, whose opening
 * answer is the view. The view is kept under `view` (each newer one replacing
 * the last), the environment's guidance is the system instructions, and node
 * ids the model wrote in a plan are made into identity records. A client's
 * `ref` is never part of an answer, and is denied as a key in case one ever were.
 */
export function environmentEvidenceRuntime(context: EnvironmentCallContext, systemInstructions: NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["systemInstructions"]>): AutomationStudioLlmEvidenceRuntimeBinding {
  const { environment, names, store } = context;
  return {
    domainId: names.domainId,
    deniedEvidenceKeys: ["ref"],
    observedStateKeys: ["view"],
    systemInstructions,
    tools: [environmentShowMoreTool(environment)],
    runsNodes: { runnable: Object.keys(environment.actions).map((name) => names.action(name)) },
    async executeTool(input) {
      if (input.toolId === CORE_SHOW_MORE_TOOL_ID) return runEnvironmentShowMore(context, input);
      if (input.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID) return await runEnvironmentNodeCall(context, input);
      return environmentRefusal("environment.unknown_tool", `${input.toolId} is not a tool of ${environment.id}; its actions run through ${AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID}.`);
    },
    async captureStateDigest() {
      const session = environmentClientSession(environment, store);
      return session.ok ? environmentViewDigest(session.view) : undefined;
    },
    resolvePlanNodeParameters: (input) => resolveEnvironmentPlanParameters(context, input)
  };
}
