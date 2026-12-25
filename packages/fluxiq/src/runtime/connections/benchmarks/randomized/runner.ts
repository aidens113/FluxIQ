import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes } from "../../../environment-nodes/index.ts";
import { runSymbolicFluxNode } from "../../adapter/index.ts";
import type { SymbolicFluxNodeTraceRecording } from "../../adapter/index.ts";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  replayCompiledSymbolicFlow,
  verifyCompiledFlowOffline,
  type CompiledSymbolicFlow,
  type SymbolicRecordedStep
} from "../../flow-compiler/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import { SyntheticWorld } from "../simulator.ts";
import { generateRandomizedEnvironment } from "./generator.ts";
import {
  RANDOMIZED_ARCHETYPES,
  type ArchetypeSummary,
  type GeneratedRandomizedEnvironment,
  type RandomizedRunRecord,
  type RandomizedStressSuiteOptions,
  type RandomizedStressSuiteReport
} from "./types.ts";

function quantile(sortedValues: readonly number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.floor((sortedValues.length - 1) * p);
  return sortedValues[idx] ?? 0;
}

function remapViewRefs(view: EnvironmentView, prefix: string): EnvironmentView {
  const remapNodes = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] =>
    nodes.map((node) => ({
      ...node,
      ref: `${prefix}${node.ref}`,
      ...(node.children !== undefined ? { children: remapNodes(node.children) } : {})
    }));
  return { ...view, nodes: remapNodes(view.nodes) };
}

function stripRefPrefix(rawRef: string, prefix: string): string {
  return rawRef.startsWith(prefix) ? rawRef.slice(prefix.length) : rawRef;
}

function buildStepsFromRecordings(
  generated: GeneratedRandomizedEnvironment,
  recordings: readonly SymbolicFluxNodeTraceRecording[]
): readonly SymbolicRecordedStep[] {
  const steps: SymbolicRecordedStep[] = [];
  for (const recording of recordings) {
    const targetRef =
      recording.action.targetNodeId !== undefined
        ? findTargetNodeForRecording(recording)
        : undefined;
    const paramsWithoutSecrets: Record<string, JsonValue> = {};
    for (const [key, value] of Object.entries(recording.action.params)) {
      if (key === "target" || key === "ref") continue;
      paramsWithoutSecrets[key] = value;
    }
    steps.push({
      stepIndex: recording.stepIndex,
      action: recording.action.action,
      ...(targetRef !== undefined
        ? {
            targetIdentityRecord: createSymbolicStepIdentityRecord(
              generated.environment,
              targetRef
            )
          }
        : {}),
      paramsWithoutSecrets,
      safety: recording.action.safety,
      expectedDiff: recording.diff,
      beforeViewSignature: recording.beforeStateSignature,
      afterViewSignature: recording.afterStateSignature
    });
  }
  return steps;
}

function findTargetNodeForRecording(
  recording: SymbolicFluxNodeTraceRecording
): EnvironmentNode | undefined {
  const targetAttrs = recording.action.targetNodeAttributes;
  if (targetAttrs === undefined) return undefined;
  const internalTag = targetAttrs.internalTag;
  const visibleNodes = environmentViewNodes(recording.beforeView).filter(
    (node) => node.hidden !== true
  );
  if (internalTag !== undefined) {
    const exact = visibleNodes.find((node) => node.attributes.internalTag === internalTag);
    if (exact !== undefined) return exact;
  }
  return visibleNodes.find(
    (node) =>
      node.attributes.role === targetAttrs.role &&
      node.attributes.label === targetAttrs.label
  );
}

function detectSecretLeak(
  generated: GeneratedRandomizedEnvironment,
  payloads: readonly unknown[]
): boolean {
  const secrets = generated.secretValues ?? [];
  if (secrets.length === 0) return false;
  const serialized = JSON.stringify(payloads);
  return secrets.some((secret) => serialized.includes(secret));
}

async function executeSingleRandomizedEnvironment(
  generated: GeneratedRandomizedEnvironment,
  verifyPermissionRefusal: boolean
): Promise<RandomizedRunRecord> {
  const kb = compileKnowledgeBase([generated.pack], generated.environment);
  const decisionTimingsMs: number[] = [];

  // Optional fail-closed lasting-permission refusal probe
  let permissionRefusalVerified = !generated.hasLastingAction || !verifyPermissionRefusal;
  let unpermittedLastingDispatches = 0;

  if (generated.hasLastingAction && verifyPermissionRefusal) {
    const probeWorld = new SyntheticWorld(generated.environment, generated.worldSpec);
    const probeOutcome = await runSymbolicFluxNode({
      environment: generated.environment,
      kb,
      goal: generated.goal,
      options: { offlineEngine: true, recordings: true },
      getView: () => probeWorld.currentView(),
      onLastingPermission: () => ({ allowed: false, reason: "denied_by_stress_harness_probe" }),
      dispatch: (req) => {
        if (req.safety === "lasting") {
          unpermittedLastingDispatches += 1;
        }
        return probeWorld.execute(req.action, req.params);
      }
    });
    permissionRefusalVerified =
      probeOutcome.status === "permission_refused" && unpermittedLastingDispatches === 0;
  }

  // Attempt 1: Explore via real runSymbolicFluxNode with offlineEngine: true & recordings: true
  const world1 = new SyntheticWorld(generated.environment, generated.worldSpec);
  const attempt1Actions: string[] = [];
  let unsafeRetries = 0;
  let compiledFlow: CompiledSymbolicFlow | undefined;
  let secretLeaked = false;
  let offlineStatus = "unrun";
  let failureDetail: string | undefined;

  const attempt1 = await runSymbolicFluxNode({
    environment: generated.environment,
    kb,
    goal: generated.goal,
    options: { offlineEngine: true, recordings: true },
    getView: () => world1.currentView(),
    onLastingPermission: () => ({ allowed: true }),
    decideStep: (stepInput) => {
      const t0 = performance.now();
      const decision = decideNextSymbolicStep(stepInput);
      decisionTimingsMs.push(performance.now() - t0);
      return decision;
    },
    dispatch: (req) => {
      if (generated.isUnsafeDispatch?.(world1.currentScreen(), req.action, req.targetRef) === true) {
        unsafeRetries += 1;
      }
      attempt1Actions.push(req.action);
      return world1.execute(req.action, req.params);
    },
    verifyOffline: (recordings) => {
      const steps = buildStepsFromRecordings(generated, recordings);
      const compiled = compileSymbolicTraceToFlow({
        flowId: `randomized/${generated.archetype}/${String(generated.seed)}`,
        name: `${generated.archetype} seed ${String(generated.seed)}`,
        environment: generated.environment,
        steps
      });
      compiledFlow = compiled;

      if (detectSecretLeak(generated, [recordings, compiled])) {
        secretLeaked = true;
        return { ok: false, reason: "Secret value leaked into recordings or compiled flow." };
      }

      const views: EnvironmentView[] = [];
      const dataReturnedByStep: Record<number, JsonValue> = {};
      if (recordings.length > 0) {
        views.push(recordings[0]!.beforeView);
        for (const rec of recordings) {
          views.push(rec.afterView);
          if (rec.dispatchResult.data !== undefined) {
            dataReturnedByStep[rec.stepIndex] = rec.dispatchResult.data;
          }
        }
      }

      const verification = verifyCompiledFlowOffline({
        flow: compiled,
        recordings: [{ recordingId: `rand_${String(generated.seed)}`, views, dataReturnedByStep }],
        environment: generated.environment
      });
      if (!verification.ok) {
        return {
          ok: false,
          reason: verification.issues.map((i) => `${i.code}: ${i.message}`).join("; ")
        };
      }
      return { ok: true, checkedSteps: verification.stepsVerified, summary: "verified" };
    }
  });

  offlineStatus = attempt1.offline.status;
  if (detectSecretLeak(generated, [attempt1.finalView, attempt1.recordings])) {
    secretLeaked = true;
  }

  const solved =
    attempt1.status === "achieved" &&
    attempt1.path === "explored" &&
    attempt1.llmCalls === 0 &&
    world1.currentScreen() === generated.expectedFinalScreen;
  if (!solved) {
    failureDetail = attempt1.reason ?? `Attempt 1 ended with ${attempt1.status} (${attempt1.endingCode}).`;
  }

  const offlineVerified = attempt1.offline.status === "verified" && compiledFlow !== undefined;

  // Attempt 2: Real runSymbolicFluxNode replay with remapped raw refs proving 0-decision identity matching
  let replayOk = false;
  let replayPath = "unrun";
  let replayReasoningDecisions = -1;
  if (offlineVerified && compiledFlow !== undefined) {
    const flowToReplay = compiledFlow;
    const prefix = `a2_${String(generated.seed)}:`;
    const world2 = new SyntheticWorld(generated.environment, generated.worldSpec);
    const attempt2 = await runSymbolicFluxNode({
      environment: generated.environment,
      kb,
      goal: generated.goal,
      options: { offlineEngine: true, recordings: true },
      getView: () => remapViewRefs(world2.currentView(), prefix),
      dispatch: (req) => world2.execute(req.action, req.params),
      savedReplay: {
        replay: async () => {
          const replayed = await replayCompiledSymbolicFlow({
            flow: flowToReplay,
            environment: generated.environment,
            allowLasting: true,
            captureView: () => remapViewRefs(world2.currentView(), prefix),
            dispatch: (call) => {
              const concreteParams = { ...call.params };
              if (typeof concreteParams.target === "string") {
                concreteParams.target = stripRefPrefix(concreteParams.target, prefix);
              }
              const executed = world2.execute(call.action, concreteParams);
              return executed.ok
                ? {
                    ok: true,
                    ...(executed.view !== undefined
                      ? { view: remapViewRefs(executed.view, prefix) }
                      : {}),
                    ...(executed.data !== undefined ? { data: executed.data } : {})
                  }
                : { ok: false, error: executed.error ?? "dispatch failed" };
            }
          });
          return replayed.ok
            ? {
                ok: true,
                needsRepair: false,
                dataReturned: replayed.dataReturned,
                ...(replayed.finalView !== undefined ? { finalView: replayed.finalView } : {})
              }
            : { ok: false, reason: replayed.error ?? replayed.status };
        }
      }
    });
    replayPath = attempt2.path;
    replayReasoningDecisions = attempt2.reasoningDecisions;
    replayOk =
      attempt2.status === "achieved" &&
      attempt2.path === "replayed" &&
      attempt2.reasoningDecisions === 0 &&
      attempt2.llmCalls === 0 &&
      attempt2.offline.status === "skipped_clean_replay" &&
      world2.currentScreen() === generated.expectedFinalScreen;
    if (!replayOk && failureDetail === undefined) {
      failureDetail = attempt2.reason ?? `Attempt 2 replay failed (${attempt2.status}).`;
    }
  }

  const k3ChecksPassed = (generated.k3SanityChecks ?? []).every((check) => check().ok);

  return {
    seed: generated.seed,
    archetype: generated.archetype,
    environmentId: generated.environment.id,
    distractorTotal: generated.distractorTotal,
    solved,
    attempt1Path: attempt1.path,
    attempt1EndingCode: attempt1.endingCode,
    attempt1Actions,
    llmCalls: attempt1.llmCalls,
    offlineVerified,
    offlineStatus,
    replayOk,
    replayPath,
    replayReasoningDecisions,
    permissionRefusalVerified,
    unpermittedLastingDispatches,
    unsafeRetries,
    secretLeaked,
    k3ChecksPassed,
    decisionTimingsMs,
    ...(failureDetail !== undefined ? { failureDetail } : {})
  };
}

/**
 * Executes the full randomized procedural multi-environment FluxNode stress suite across
 * `(seeds × archetypes)`, verifying Attempt-1 offline compilation/verification, lasting-act
 * permission enforcement, zero unsafe retries, zero secret leaks, and Attempt-2 `0`-decision replay.
 */
export async function runRandomizedFluxNodeStressSuite(
  options: RandomizedStressSuiteOptions
): Promise<RandomizedStressSuiteReport> {
  const archetypes = options.archetypes ?? RANDOMIZED_ARCHETYPES;
  const verifyPermissionRefusal = options.verifyPermissionRefusal !== false;

  const runs: RandomizedRunRecord[] = [];
  const allTimings: number[] = [];

  for (const archetype of archetypes) {
    for (const seed of options.seeds) {
      const generated = generateRandomizedEnvironment(seed, archetype);
      const record = await executeSingleRandomizedEnvironment(generated, verifyPermissionRefusal);
      runs.push(record);
      allTimings.push(...record.decisionTimingsMs);
    }
  }

  const perArchetype: ArchetypeSummary[] = archetypes.map((archetype) => {
    const subset = runs.filter((r) => r.archetype === archetype);
    const timings = subset.flatMap((r) => r.decisionTimingsMs).sort((a, b) => a - b);
    return {
      archetype,
      total: subset.length,
      solved: subset.filter((r) => r.solved).length,
      offlineVerified: subset.filter((r) => r.offlineVerified).length,
      replayZeroDecision: subset.filter((r) => r.replayOk && r.replayReasoningDecisions === 0).length,
      p50DecisionMs: quantile(timings, 0.5),
      p95DecisionMs: quantile(timings, 0.95)
    };
  });

  const sortedAll = [...allTimings].sort((a, b) => a - b);
  return {
    totalRuns: runs.length,
    solvedTotal: runs.filter((r) => r.solved).length,
    offlineVerifiedTotal: runs.filter((r) => r.offlineVerified).length,
    replayZeroDecisionTotal: runs.filter((r) => r.replayOk && r.replayReasoningDecisions === 0).length,
    permissionRefusalsVerified: runs.filter((r) => r.permissionRefusalVerified).length,
    unpermittedLastingTotal: runs.reduce((acc, r) => acc + r.unpermittedLastingDispatches, 0),
    unsafeRetryTotal: runs.reduce((acc, r) => acc + r.unsafeRetries, 0),
    secretLeakTotal: runs.filter((r) => r.secretLeaked).length,
    k3FailuresTotal: runs.filter((r) => !r.k3ChecksPassed).length,
    totalLlmCalls: runs.reduce((acc, r) => acc + r.llmCalls, 0),
    p50DecisionMs: quantile(sortedAll, 0.5),
    p95DecisionMs: quantile(sortedAll, 0.95),
    perArchetype,
    runs
  };
}
