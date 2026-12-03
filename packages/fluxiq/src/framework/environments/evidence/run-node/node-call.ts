import type { JsonObject } from "../../../../core/index.ts";
import { AUTOMATION_STUDIO_NODE_REPLAY_KEY, AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES, AUTOMATION_STUDIO_NODE_WRITE_KEY, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentDeclarationRefusal } from "../../permission/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import { readEnvironmentNodeCall } from "./call-input.ts";
import type { EnvironmentNodeCallScope } from "./call-scope.ts";
import { runEnvironmentLiveCall } from "./live-call.ts";
import { runEnvironmentReplayCall } from "./replay-call.ts";
import { environmentStartGate } from "./start-gate.ts";
import { writeEnvironmentStep } from "./written-step.ts";

/**
 * Core's `core.run_node` for an environment: the one path every call of an
 * environment's node takes, whether the model runs it now, writes it as a step
 * without running it (`write: true`), or Core's test runs a drafted step again
 * (`replay`). The node must be one of this environment's actions, `<id>.<action>`;
 * any other is refused before anything reaches the client.
 *
 * Two things are refused here, before the call is made at all: a call of an
 * action that must say what it would lastingly do, and does not
 * (`environmentDeclarationRefusal`; a replayed step too, since one that never
 * said would reach the client with nobody asked), and a model's call made before
 * its build reached the start it was told (`environmentStartGate`).
 */
export async function runEnvironmentNodeCall(context: EnvironmentCallContext, input: EnvironmentNodeCallScope): Promise<AutomationStudioLlmEvidenceToolExecutionResult> {
  const { environment, names } = context;
  const node = typeof input.value.node === "string" ? input.value.node : "";
  const actionName = names.actionOf(node);
  const replay = input.value[AUTOMATION_STUDIO_NODE_REPLAY_KEY];
  if (replay !== undefined) {
    const undeclared = replay === "step" && actionName !== undefined ? environmentDeclarationRefusal(environment, actionName, parametersOf(input), input.value.consequences) : undefined;
    if (undeclared) return { kind: "llm_evidence_tool_execution", evidence: { ok: false, ...undeclared }, effectApplied: false, resultCode: AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES.failed };
    const answer = await runEnvironmentReplayCall(context, input);
    if (replay === "step" && answer.resultCode === AUTOMATION_STUDIO_NODE_REPLAY_RESULT_CODES.replayed) environmentStartGate.ran(context, input);
    return answer;
  }
  if (actionName === undefined) return environmentRefusal("environment.node_not_runnable", `${node || "That node"} is not a node of ${environment.id}.`, { runnable: Object.keys(environment.actions).map((name) => names.action(name)) });
  const write = input.value[AUTOMATION_STUDIO_NODE_WRITE_KEY];
  if (write !== undefined && typeof write !== "boolean") return environmentRefusal("environment.invalid_params", "write must be true or false.");
  const reading = readEnvironmentNodeCall(actionName, node, environment.actions[actionName]!, input.value);
  if (!reading.ok) return environmentRefusal(reading.code, reading.message);
  if (write === true) return writeEnvironmentStep(context, reading.call, input);
  const refused = environmentDeclarationRefusal(environment, actionName, reading.call.params, input.value.consequences) ?? environmentStartGate.refusal(context, reading.call, input);
  if (refused) return environmentRefusal(refused.code, refused.message);
  const answer = await runEnvironmentLiveCall(context, reading.call, input);
  // A call refused before it was sent states no step, and went nowhere.
  if (answer.draft !== undefined) environmentStartGate.ran(context, input);
  return answer;
}

function parametersOf(input: EnvironmentNodeCallScope): JsonObject {
  const given = input.value.parameters;
  return typeof given === "object" && given !== null && !Array.isArray(given) ? given : {};
}
