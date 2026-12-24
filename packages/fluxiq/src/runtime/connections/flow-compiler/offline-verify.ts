import type { JsonObject } from "@fluxiq/contracts/core";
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
import { checkExpectedStepTransition, findStepSecretOrRefLeak } from "./transition-check.ts";
import type {
  OfflineFlowRecording,
  OfflineFlowRecordingInput,
  OfflineFlowStepVerification,
  OfflineFlowVerificationIssue,
  OfflineFlowVerificationResult,
  VerifyCompiledFlowOfflineInput
} from "./types.ts";

const DEFAULT_TARGET_PARAM_NAME = "target";

function isViewSequence(recordings: OfflineFlowRecordingInput): recordings is readonly EnvironmentView[] {
  const first = recordings[0];
  return first !== undefined && Array.isArray((first as EnvironmentView).nodes);
}

function normalizeRecordings(recordings: OfflineFlowRecordingInput): readonly OfflineFlowRecording[] {
  if (recordings.length === 0) return [];
  if (isViewSequence(recordings)) {
    return [{ recordingId: "recording_0", views: recordings }];
  }
  return recordings;
}

/**
 * Deterministically replays every step of a `CompiledSymbolicFlow` against recorded
 * `EnvironmentView` snapshots with ZERO live actions and ZERO LLM calls.
 *
 * Verifies per recording and per step:
 * 1. Environment compatibility and non-empty recordings.
 * 2. Zero raw `ref` or secret leaks in compiled steps.
 * 3. Target identity resolution via Core's weighted point-scoring matcher (`matchEnvironmentNode`).
 * 4. Action declaration, offered-on-node capability, enabled state, parameter schema, and `environment.check`.
 * 5. Lasting safety declaration integrity (`action.lasting` / `environment.lastingAct` must be `"lasting"`).
 * 6. Expected transition outcomes (`ViewStateDiff` context/attribute changes, data presence, and view signatures).
 */
export function verifyCompiledFlowOffline<A extends EnvironmentActions>(
  input: VerifyCompiledFlowOfflineInput<A>
): OfflineFlowVerificationResult {
  const { flow, environment } = input;
  const issues: OfflineFlowVerificationIssue[] = [];
  const stepResults: OfflineFlowStepVerification[] = [];

  if (flow.environmentId !== environment.id) {
    issues.push({
      code: "environment_mismatch",
      message: `Compiled flow targets environment "${flow.environmentId}", but verifier received "${environment.id}".`
    });
  }

  const normalizedRecordings = normalizeRecordings(input.recordings);
  if (normalizedRecordings.length === 0) {
    issues.push({
      code: "empty_recordings",
      message: "Offline Flow verification requires at least one recorded EnvironmentView sequence."
    });
    return {
      ok: false,
      flowId: flow.flowId,
      flowDigest: flow.digest,
      recordingsChecked: 0,
      stepsVerified: 0,
      stepResults,
      issues
    };
  }

  const rules = environmentNodeRules(environment);
  let stepsVerified = 0;

  for (const recording of normalizedRecordings) {
    for (const step of flow.steps) {
      const stepIssues: OfflineFlowVerificationIssue[] = [];
      let matchedScore: number | undefined;

      const leakMessage = findStepSecretOrRefLeak(environment, step);
      if (leakMessage !== undefined) {
        stepIssues.push({
          code: "secret_or_ref_leak",
          recordingId: recording.recordingId,
          stepIndex: step.stepIndex,
          message: leakMessage
        });
      }

      const rawBeforeView = recording.views[step.stepIndex];
      if (rawBeforeView === undefined) {
        stepIssues.push({
          code: "missing_recording_view",
          recordingId: recording.recordingId,
          stepIndex: step.stepIndex,
          message: `Recording "${recording.recordingId}" is missing pre-step view at index ${String(step.stepIndex)}.`
        });
        issues.push(...stepIssues);
        stepResults.push({
          recordingId: recording.recordingId,
          stepIndex: step.stepIndex,
          action: step.action,
          ok: false,
          issues: stepIssues
        });
        continue;
      }

      const beforeView = environmentViewWithoutSecrets(rawBeforeView);
      const actionDef = Object.hasOwn(environment.actions, step.action)
        ? environment.actions[step.action]
        : undefined;

      if (actionDef === undefined) {
        stepIssues.push({
          code: "undeclared_action",
          recordingId: recording.recordingId,
          stepIndex: step.stepIndex,
          message: `Action "${step.action}" is not declared on environment "${environment.id}".`
        });
      } else {
        if (actionDef.lasting !== undefined && step.safety !== "lasting") {
          stepIssues.push({
            code: "safety_mismatch",
            recordingId: recording.recordingId,
            stepIndex: step.stepIndex,
            message: `Action "${step.action}" declares lasting class "${actionDef.lasting}", but compiled step safety is "${step.safety}".`
          });
        }

        const targetParamName = step.targetParamName ?? DEFAULT_TARGET_PARAM_NAME;
        const concreteParams: JsonObject = { ...step.paramsWithoutSecrets };
        const callNodes: Record<string, EnvironmentNodeAttributeMap> = {};
        let matchedNode: EnvironmentNode | undefined;

        if (step.targetIdentityRecord !== undefined) {
          const visibleNodes = environmentViewNodes(beforeView).filter(
            (node) => node.hidden !== true
          );
          const match = matchEnvironmentNode(rules, step.targetIdentityRecord, visibleNodes);

          if (match.status === "none") {
            stepIssues.push({
              code: "target_not_found",
              recordingId: recording.recordingId,
              stepIndex: step.stepIndex,
              message: `Could not resolve target node for step ${String(step.stepIndex)} ("${step.action}") on recording "${recording.recordingId}".`
            });
          } else if (match.status === "ambiguous") {
            stepIssues.push({
              code: "target_ambiguous",
              recordingId: recording.recordingId,
              stepIndex: step.stepIndex,
              message: `Target resolution for step ${String(step.stepIndex)} ("${step.action}") was ambiguous across ${String(match.nodes.length)} nodes.`
            });
          } else {
            matchedNode = match.node;
            matchedScore = match.score.normalizedScore;

            if (matchedNode.attributes.disabled === true) {
              stepIssues.push({
                code: "target_disabled",
                recordingId: recording.recordingId,
                stepIndex: step.stepIndex,
                message: `Resolved target node for step ${String(step.stepIndex)} ("${step.action}") is disabled.`
              });
            }

            const offered =
              actionDef.offeredOn === "shown" ||
              (matchedNode.actions?.includes(step.action) ?? false);
            if (!offered) {
              stepIssues.push({
                code: "action_not_offered",
                recordingId: recording.recordingId,
                stepIndex: step.stepIndex,
                message: `Resolved target node does not offer action "${step.action}" at step ${String(step.stepIndex)}.`
              });
            }

            concreteParams[targetParamName] = matchedNode.ref;
            callNodes[targetParamName] = structuredClone(matchedNode.attributes);
          }
        }

        if (step.targetIdentityRecord === undefined || matchedNode !== undefined) {
          const parsedParams = actionDef.params.safeParse(concreteParams);
          if (!parsedParams.success) {
            const reason = parsedParams.error.issues
              .map((issue) => `${issue.path.join(".") || "params"}: ${issue.message}`)
              .join("; ");
            stepIssues.push({
              code: "invalid_params",
              recordingId: recording.recordingId,
              stepIndex: step.stepIndex,
              message: `Parameters for step ${String(step.stepIndex)} ("${step.action}") failed schema validation: ${reason}`
            });
          } else {
            const actionCall: EnvironmentActionCall = {
              action: step.action,
              params: concreteParams,
              nodes: callNodes
            };

            if (environment.check !== undefined) {
              const checkVerdict = environment.check(actionCall, beforeView);
              if (checkVerdict !== true) {
                stepIssues.push({
                  code: "invalid_params",
                  recordingId: recording.recordingId,
                  stepIndex: step.stepIndex,
                  message: `Environment check rejected step ${String(step.stepIndex)} ("${step.action}"): ${checkVerdict}`
                });
              }
            }

            const dynamicLasting = environment.lastingAct?.(actionCall);
            if (dynamicLasting !== undefined && step.safety !== "lasting") {
              stepIssues.push({
                code: "safety_mismatch",
                recordingId: recording.recordingId,
                stepIndex: step.stepIndex,
                message: `Environment lastingAct classified step ${String(step.stepIndex)} ("${step.action}") as "${dynamicLasting}", but step safety is "${step.safety}".`
              });
            }
          }
        }

        const rawAfterView = recording.views[step.stepIndex + 1];
        const stepData = recording.dataReturnedByStep?.[step.stepIndex];

        if (rawAfterView === undefined) {
          if (actionDef.returns === "view" || step.expectedDiff !== undefined) {
            stepIssues.push({
              code: "missing_recording_view",
              recordingId: recording.recordingId,
              stepIndex: step.stepIndex,
              message: `Recording "${recording.recordingId}" is missing post-step view at index ${String(step.stepIndex + 1)}.`
            });
          }
        } else {
          const afterView = environmentViewWithoutSecrets(rawAfterView);
          const beforeWm = ingestEnvironmentView({
            environment,
            view: beforeView,
            viewSequence: step.stepIndex
          });
          const nextViewSequence = step.stepIndex + 1;
          const afterWm = ingestEnvironmentView({
            environment,
            view: afterView,
            previous: beforeWm,
            viewSequence: nextViewSequence,
            ...(stepData !== undefined ? { dataReturned: stepData } : {})
          });

          stepIssues.push(
            ...checkExpectedStepTransition(
              step,
              beforeWm,
              afterWm,
              step.expectedDiff,
              stepData,
              recording.recordingId
            )
          );
        }
      }

      const stepOk = stepIssues.length === 0;
      if (stepOk) stepsVerified += 1;
      issues.push(...stepIssues);
      stepResults.push({
        recordingId: recording.recordingId,
        stepIndex: step.stepIndex,
        action: step.action,
        ok: stepOk,
        ...(matchedScore !== undefined ? { matchedScore } : {}),
        issues: stepIssues
      });
    }
  }

  return {
    ok: issues.length === 0,
    flowId: flow.flowId,
    flowDigest: flow.digest,
    recordingsChecked: normalizedRecordings.length,
    stepsVerified,
    stepResults,
    issues
  };
}
