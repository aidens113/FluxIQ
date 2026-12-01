import { AUTOMATION_STUDIO_NODE_REPLAY_KEY, AUTOMATION_STUDIO_NODE_WRITE_KEY, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import { readEnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { runEnvironmentLiveCall } from "./live-call.ts";
import { runEnvironmentReplayCall } from "./replay-call.ts";
import { writeEnvironmentStep } from "./written-step.ts";

/**
 * Core's `core.run_node` for an environment: the one path every call of an
 * environment's node takes, whether the model runs it now, writes it as a step
 * without running it (`write: true`), or Core's test runs a drafted step again
 * (`replay`). The node must be one of this environment's actions, `<id>.<action>`;
 * any other is refused before anything reaches the client.
 */
export async function runEnvironmentNodeCall(context: EnvironmentCallContext, input: EnvironmentNodeCallScope): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, names } = context;
  if (input.value[AUTOMATION_STUDIO_NODE_REPLAY_KEY] !== undefined) return await runEnvironmentReplayCall(context, input);
  const node = typeof input.value.node === "string" ? input.value.node : "";
  const actionName = names.actionOf(node);
  if (actionName === undefined) return environmentRefusal("environment.node_not_runnable", `${node || "That node"} is not a node of ${environment.id}.`, { runnable: Object.keys(environment.actions).map((name) => names.action(name)) });
  const write = input.value[AUTOMATION_STUDIO_NODE_WRITE_KEY];
  if (write !== undefined && typeof write !== "boolean") return environmentRefusal("environment.invalid_params", "write must be true or false.");
  const reading = readEnvironmentNodeCall(actionName, node, environment.actions[actionName]!, input.value);
  if (!reading.ok) return environmentRefusal(reading.code, reading.message);
  return write === true ? writeEnvironmentStep(context, reading.call, input) : await runEnvironmentLiveCall(context, reading.call, input);
}
