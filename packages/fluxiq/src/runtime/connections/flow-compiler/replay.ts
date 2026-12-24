import type { ActionSafetyLevel } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  environmentViewWithoutSecrets,
  type EnvironmentActionCall,
  type EnvironmentActions,
  type EnvironmentNode,
  type EnvironmentNodeAttributeMap,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  environmentNodeRules,
  environmentViewNodes,
  matchEnvironmentNode
} from "../../environment-nodes/index.ts";
import { ingestEnvironmentView } from "../working-memory/index.ts";
import type {
  ReplayCompiledSymbolicFlowInput,
  ReplayCompiledSymbolicFlowResult,
  ReplayStepOutcome
} from "./types.ts";

const DEFAULT_TARGET_PARAM_NAME = "target";

/**
 * Replays a `CompiledSymbolicFlow` at native speed with ZERO symbolic reasoning decisions
 * and ZERO LLM calls. Resolves each step's target node via Core's weighted identity matcher,
 * enforces lasting-action permission gates, and dispatches concrete actions sequentially.
 */
export async function replayCompiledSymbolicFlow<A extends EnvironmentActions>(
  input: ReplayCompiledSymbolicFlowInput<A>
): Promise<ReplayCompiledSymbolicFlowResult> {
  const { flow, environment, dispatch, captureView } = input;
  const allowLasting = input.allowLasting === true;
  const stepOutcomes: ReplayStepOutcome[] = [];
  const dataReturned: JsonValue[] = [];

  if (flow.environmentId !== environment.id) {
    return {
      ok: false,
      status: "environment_mismatch",
      flowId: flow.flowId,
      flowDigest: flow.digest,
      reasoningDecisions: 0,
      stepsExecuted: 0,
      stepOutcomes,
      dataReturned,
      error: `Flow targets environment "${flow.environmentId}", but replay received "${environment.id}".`
    };
  }

  const rules = environmentNodeRules(environment);
  let currentView: EnvironmentView = await captureView();
  let completedSteps = 0;

  for (const step of flow.steps) {
    const sanitizedBefore = environmentViewWithoutSecrets(currentView);
    const beforeWm = ingestEnvironmentView({
      environment,
      view: sanitizedBefore,
      viewSequence: step.stepIndex
    });

    const actionDef = Object.hasOwn(environment.actions, step.action)
      ? environment.actions[step.action]
      : undefined;

    if (actionDef === undefined) {
      const error = `Action "${step.action}" is not declared on environment "${environment.id}".`;
      stepOutcomes.push({
        stepIndex: step.stepIndex,
        action: step.action,
        ok: false,
        beforeViewSignature: beforeWm.stateSignature,
        error
      });
      return {
        ok: false,
        status: "action_not_offered",
        flowId: flow.flowId,
        flowDigest: flow.digest,
        reasoningDecisions: 0,
        stepsExecuted: completedSteps,
        stepOutcomes,
        dataReturned,
        finalView: currentView,
        error
      };
    }

    const targetParamName = step.targetParamName ?? DEFAULT_TARGET_PARAM_NAME;
    const concreteParams: JsonObject = structuredClone(step.paramsWithoutSecrets);
    const callNodes: Record<string, EnvironmentNodeAttributeMap> = {};
    let matchedNode: EnvironmentNode | undefined;
    let matchedScore: number | undefined;

    if (step.targetIdentityRecord !== undefined) {
      const visibleNodes = environmentViewNodes(sanitizedBefore).filter(
        (node) => node.hidden !== true
      );
      const match = matchEnvironmentNode(rules, step.targetIdentityRecord, visibleNodes);

      if (match.status !== "matched") {
        const error =
          match.status === "ambiguous"
            ? `Ambiguous target resolution for step ${String(step.stepIndex)} ("${step.action}") across ${String(match.nodes.length)} nodes.`
            : `No matching target node found for step ${String(step.stepIndex)} ("${step.action}").`;
        stepOutcomes.push({
          stepIndex: step.stepIndex,
          action: step.action,
          ok: false,
          beforeViewSignature: beforeWm.stateSignature,
          error
        });
        return {
          ok: false,
          status: "target_resolution_failed",
          flowId: flow.flowId,
          flowDigest: flow.digest,
          reasoningDecisions: 0,
          stepsExecuted: completedSteps,
          stepOutcomes,
          dataReturned,
          finalView: currentView,
          error
        };
      }

      matchedNode = match.node;
      matchedScore = match.score.normalizedScore;

      const offered =
        actionDef.offeredOn === "shown" || (matchedNode.actions?.includes(step.action) ?? false);
      if (!offered || matchedNode.attributes.disabled === true) {
        const error =
          matchedNode.attributes.disabled === true
            ? `Resolved target node is disabled at step ${String(step.stepIndex)} ("${step.action}").`
            : `Resolved target node does not offer action "${step.action}" at step ${String(step.stepIndex)}.`;
        stepOutcomes.push({
          stepIndex: step.stepIndex,
          action: step.action,
          ok: false,
          ...(matchedScore !== undefined ? { matchedScore } : {}),
          beforeViewSignature: beforeWm.stateSignature,
          error
        });
        return {
          ok: false,
          status: "action_not_offered",
          flowId: flow.flowId,
          flowDigest: flow.digest,
          reasoningDecisions: 0,
          stepsExecuted: completedSteps,
          stepOutcomes,
          dataReturned,
          finalView: currentView,
          error
        };
      }

      concreteParams[targetParamName] = matchedNode.ref;
      callNodes[targetParamName] = structuredClone(matchedNode.attributes);
    }

    const actionCall: EnvironmentActionCall = {
      action: step.action,
      params: concreteParams,
      nodes: callNodes
    };
    const isLasting =
      step.safety === "lasting" ||
      actionDef.lasting !== undefined ||
      environment.lastingAct?.(actionCall) !== undefined;
    const effectiveSafety: ActionSafetyLevel = isLasting ? "lasting" : step.safety;

    if (isLasting && !allowLasting) {
      const error = `Lasting action "${step.action}" at step ${String(step.stepIndex)} requires explicit permission.`;
      stepOutcomes.push({
        stepIndex: step.stepIndex,
        action: step.action,
        ok: false,
        ...(matchedScore !== undefined ? { matchedScore } : {}),
        beforeViewSignature: beforeWm.stateSignature,
        error
      });
      return {
        ok: false,
        status: "permission_required",
        flowId: flow.flowId,
        flowDigest: flow.digest,
        reasoningDecisions: 0,
        stepsExecuted: completedSteps,
        stepOutcomes,
        dataReturned,
        finalView: currentView,
        error
      };
    }

    const dispatchResult = await dispatch({
      stepIndex: step.stepIndex,
      action: step.action,
      params: concreteParams,
      safety: effectiveSafety,
      requiresPermission: isLasting
    });

    if (!dispatchResult.ok) {
      const error =
        dispatchResult.error ??
        `Action dispatch failed for step ${String(step.stepIndex)} ("${step.action}").`;
      stepOutcomes.push({
        stepIndex: step.stepIndex,
        action: step.action,
        ok: false,
        ...(matchedScore !== undefined ? { matchedScore } : {}),
        beforeViewSignature: beforeWm.stateSignature,
        error
      });
      return {
        ok: false,
        status: "dispatch_failed",
        flowId: flow.flowId,
        flowDigest: flow.digest,
        reasoningDecisions: 0,
        stepsExecuted: completedSteps,
        stepOutcomes,
        dataReturned,
        finalView: currentView,
        error
      };
    }

    if (dispatchResult.data !== undefined) {
      dataReturned.push(dispatchResult.data);
    }

    currentView = dispatchResult.view ?? (await captureView());
    const nextViewSequence = step.stepIndex + 1;
    const afterWm = ingestEnvironmentView({
      environment,
      view: environmentViewWithoutSecrets(currentView),
      previous: beforeWm,
      viewSequence: nextViewSequence,
      ...(dispatchResult.data !== undefined ? { dataReturned: dispatchResult.data } : {})
    });

    completedSteps += 1;
    stepOutcomes.push({
      stepIndex: step.stepIndex,
      action: step.action,
      ok: true,
      ...(matchedScore !== undefined ? { matchedScore } : {}),
      ...(dispatchResult.data !== undefined ? { data: dispatchResult.data } : {}),
      beforeViewSignature: beforeWm.stateSignature,
      afterViewSignature: afterWm.stateSignature
    });
  }

  return {
    ok: true,
    status: "completed",
    flowId: flow.flowId,
    flowDigest: flow.digest,
    reasoningDecisions: 0,
    stepsExecuted: stepOutcomes.length,
    stepOutcomes,
    dataReturned,
    finalView: currentView
  };
}
