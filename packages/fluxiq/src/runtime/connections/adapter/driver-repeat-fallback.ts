import type { GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { InferenceState } from "../inference/index.ts";
import { buildSafeProbeKey, type KnowledgeGapResolution } from "../knowledge-gap/index.ts";
import {
  buildSuppressedCandidateKey,
  type ResolvedSymbolicAction,
  type SymbolicDecision,
  type SymbolicRunTrackingState
} from "../planner/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { mergeActiveSubgoalForProbe, resolveGapWithDisclosureProbe } from "./disclosure-probe.ts";
import type { ProgressAwareSymbolicRepeatGuard } from "./repeat-guard.ts";
import type { SymbolicFluxNodeRunInput, SymbolicRepeatGuardVerdict } from "./types.ts";

/** Maximum bounded fallback re-selection attempts after repeatGuard refuses a candidate in one step. */
export const MAX_REPEAT_FALLBACK_ATTEMPTS = 8;

/** Maximum newly revealed visible node refs pinned alongside the acted target during focus-cone pruning. */
export const MAX_PINNED_NEW_VIEW_NODES = 64;

function collectVisibleNodeRefs(roots: readonly EnvironmentNode[], out: Set<string>): void {
  const stack: EnvironmentNode[] = [...roots];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.hidden === true) continue;
    out.add(node.ref);
    const children = node.children;
    if (children !== undefined) {
      for (let i = 0; i < children.length; i += 1) {
        stack.push(children[i]!);
      }
    }
  }
}

/**
 * Collects up to `maxRefs` visible node refs present in `afterView` that were not visible in
 * `beforeView`. Uses breadth-first order so newly revealed containers and their immediate
 * option nodes are pinned ahead of deeper structural descendants.
 */
export function collectNewlyAddedViewRefs(
  beforeView: EnvironmentView,
  afterView: EnvironmentView,
  maxRefs: number = MAX_PINNED_NEW_VIEW_NODES
): readonly string[] {
  if (maxRefs <= 0) return [];
  const beforeRefs = new Set<string>();
  collectVisibleNodeRefs(beforeView.nodes, beforeRefs);
  const added: string[] = [];
  const seenAdded = new Set<string>();
  const queue: EnvironmentNode[] = [...afterView.nodes];
  for (let q = 0; q < queue.length; q += 1) {
    const node = queue[q]!;
    if (node.hidden === true) continue;
    if (!beforeRefs.has(node.ref) && !seenAdded.has(node.ref)) {
      seenAdded.add(node.ref);
      added.push(node.ref);
      if (added.length >= maxRefs) break;
    }
    const children = node.children;
    if (children !== undefined) {
      for (let i = 0; i < children.length; i += 1) {
        queue.push(children[i]!);
      }
    }
  }
  return added;
}

type RepeatRefusalVerdict = Extract<SymbolicRepeatGuardVerdict, { readonly allowed: false }>;

/** Computes visited-item set reflecting a decision's pending `for_each` completion update. */
export function computeEffectiveVisitedIds(
  trackingState: SymbolicRunTrackingState,
  decision: SymbolicDecision
): ReadonlySet<string> | undefined {
  if (decision.forEachUpdate?.markVisitedItemId === undefined) {
    return trackingState.visitedItemIds;
  }
  return new Set<string>([
    ...(trackingState.visitedItemIds ?? []),
    decision.forEachUpdate.markVisitedItemId
  ]);
}

/** Input accepted by `resolveRepeatGuardFallback`. */
export type RepeatGuardFallbackInput = {
  readonly input: SymbolicFluxNodeRunInput;
  readonly currentMemory: WorkingMemoryState;
  readonly currentStableSig: string;
  readonly inferenceState: InferenceState;
  readonly trackingState: SymbolicRunTrackingState;
  readonly baseSuppressed: ReadonlySet<string>;
  readonly triedProbeKeys: Set<string>;
  readonly lastDisclosureNodeId: string | undefined;
  readonly consecutiveNoProgressProbes: number;
  readonly repeatGuard: ProgressAwareSymbolicRepeatGuard;
  readonly runStepDecision: (suppressed: ReadonlySet<string>) => SymbolicDecision;
  readonly initialDecision: SymbolicDecision;
  readonly initialChosen: ResolvedSymbolicAction;
  readonly initialIsSafeProbe: boolean;
  readonly initialIsDisclosureProbe: boolean;
  readonly initialProbeKind: "disclosure" | "keyboard" | "passive";
  readonly initialActiveProbeGoal: GoalSpec;
  readonly initialGapResolution: KnowledgeGapResolution | undefined;
  readonly initialRefusal: RepeatRefusalVerdict;
};

/** Result of attempting to replace a repeat-blocked candidate with an untried legal alternative. */
export type RepeatGuardFallbackResult =
  | {
      readonly resolved: true;
      readonly decision: SymbolicDecision;
      readonly chosen: ResolvedSymbolicAction;
      readonly isSafeProbe: boolean;
      readonly isDisclosureProbe: boolean;
      readonly probeKind: "disclosure" | "keyboard" | "passive";
      readonly activeProbeGoal: GoalSpec;
      readonly effectiveVisitedIds: ReadonlySet<string> | undefined;
      readonly extraReasoningDecisions: number;
      readonly usedGapFallback: boolean;
      readonly gapResolution?: KnowledgeGapResolution;
    }
  | {
      readonly resolved: false;
      readonly refusal: RepeatRefusalVerdict;
      readonly extraReasoningDecisions: number;
    };

/**
 * When `repeatGuard.check` refuses a candidate without weakening the guard itself,
 * suppresses the refused `(stateSignature, ruleId, targetNodeId)` and `actionKey` in a
 * step-local set merged with `executionMonitor.suppressedCandidates`, re-selects the
 * next legal rule candidate, and if re-selection hits `knowledge_gap`, falls back to
 * untried safe probes (skipping repeat-blocked probes via `triedProbeKeys`).
 *
 * Teacher calls are disabled (`teacherOnGap: "off"`) during fallback re-selection so
 * repeat recovery never triggers unplanned paid calls.
 */
export async function resolveRepeatGuardFallback(
  params: RepeatGuardFallbackInput
): Promise<RepeatGuardFallbackResult> {
  const {
    input,
    currentMemory,
    currentStableSig,
    inferenceState,
    trackingState,
    baseSuppressed,
    triedProbeKeys,
    lastDisclosureNodeId,
    consecutiveNoProgressProbes,
    repeatGuard,
    runStepDecision,
    initialDecision,
    initialChosen,
    initialIsSafeProbe,
    initialIsDisclosureProbe,
    initialProbeKind,
    initialActiveProbeGoal,
    initialGapResolution,
    initialRefusal
  } = params;

  const suppressedForStep = new Set<string>(baseSuppressed);
  let currentDecision = initialDecision;
  let currentChosen = initialChosen;
  let isSafeProbe = initialIsSafeProbe;
  let isDisclosureProbe = initialIsDisclosureProbe;
  let probeKind = initialProbeKind;
  let activeProbeGoal = initialActiveProbeGoal;
  let currentGapResolution = initialGapResolution;
  let skipRecordings = false;
  let enteredGapFallback = initialIsSafeProbe || initialDecision.status === "knowledge_gap";
  let extraReasoningDecisions = 0;
  let usedGapFallback = false;

  const refuse = (): RepeatGuardFallbackResult => ({
    resolved: false,
    refusal: initialRefusal,
    extraReasoningDecisions
  });

  for (let attempt = 0; attempt < MAX_REPEAT_FALLBACK_ATTEMPTS; attempt += 1) {
    if (isSafeProbe) {
      const key =
        currentGapResolution?.status === "resolved" && currentGapResolution.source === "safe_probe"
          ? currentGapResolution.probeKey
          : buildSafeProbeKey(
              currentMemory.stateSignature,
              currentChosen.action,
              currentChosen.targetNodeId,
              currentChosen.params
            );
      triedProbeKeys.add(key);
      suppressedForStep.add(currentChosen.actionKey);
    } else {
      if (currentGapResolution?.status === "resolved" && currentGapResolution.source === "offline_recording") {
        skipRecordings = true;
      }
      const winnerRuleId = currentDecision.proofTree.winner?.ruleId;
      if (winnerRuleId !== undefined) {
        suppressedForStep.add(
          buildSuppressedCandidateKey(currentMemory.stateSignature, winnerRuleId, currentChosen.targetNodeId)
        );
      }
      suppressedForStep.add(currentChosen.actionKey);
    }

    if (!enteredGapFallback) {
      const nextDecision = runStepDecision(suppressedForStep);
      extraReasoningDecisions += 1;
      if (nextDecision.status === "act" && nextDecision.action !== undefined) {
        const nextWinnerRuleId = nextDecision.proofTree.winner?.ruleId;
        const nextWinnerKey =
          nextWinnerRuleId !== undefined
            ? buildSuppressedCandidateKey(
                currentMemory.stateSignature,
                nextWinnerRuleId,
                nextDecision.action.targetNodeId
              )
            : undefined;
        // Stop immediately if a custom decider ignored suppression and returned the same blocked choice.
        if (
          suppressedForStep.has(nextDecision.action.actionKey) ||
          (nextWinnerKey !== undefined && suppressedForStep.has(nextWinnerKey))
        ) {
          return refuse();
        }
        currentDecision = nextDecision;
        currentChosen = nextDecision.action;
        isSafeProbe = false;
        isDisclosureProbe = false;
        probeKind = "passive";
        activeProbeGoal = input.goal;
        currentGapResolution = undefined;
      } else if (nextDecision.status === "knowledge_gap" && nextDecision.gap !== undefined) {
        enteredGapFallback = true;
        currentDecision = nextDecision;
      } else {
        return refuse();
      }
    }

    if (enteredGapFallback) {
      if (currentDecision.gap === undefined) return refuse();
      activeProbeGoal = mergeActiveSubgoalForProbe(
        input.goal,
        currentDecision.goalEvaluation.activeSubgoal
      );
      const {
        resolution: gapResolution,
        isDisclosureProbe: pickedDisclosureProbe,
        probeKind: pickedProbeKind
      } = await resolveGapWithDisclosureProbe({
        gap: currentDecision.gap,
        environment: input.environment,
        workingMemory: currentMemory,
        inferenceState,
        goal: activeProbeGoal,
        ...(!skipRecordings && input.gapRecordings !== undefined
          ? { recordings: input.gapRecordings }
          : {}),
        triedProbeKeys,
        previousDisclosureNodeId: lastDisclosureNodeId,
        teacherOnGap: "off",
        proofTree: currentDecision.proofTree,
        consecutiveNoProgressProbes
      });
      if (gapResolution.status !== "resolved") {
        return refuse();
      }
      usedGapFallback = true;
      currentGapResolution = gapResolution;
      isSafeProbe = gapResolution.source === "safe_probe";
      isDisclosureProbe = pickedDisclosureProbe;
      probeKind = pickedProbeKind ?? "passive";
      if (gapResolution.source === "safe_probe") {
        triedProbeKeys.add(gapResolution.probeKey);
      }
      currentChosen = {
        action: gapResolution.action,
        ...(gapResolution.targetNodeId !== undefined
          ? { targetNodeId: gapResolution.targetNodeId }
          : {}),
        params: gapResolution.params,
        safety: gapResolution.safety,
        requiresPermission: gapResolution.safety === "lasting",
        actionKey: gapResolution.actionKey
      };
    }

    const effectiveVisitedIds = computeEffectiveVisitedIds(trackingState, currentDecision);
    const verdict = repeatGuard.check({
      environment: input.environment,
      action: currentChosen.action,
      ...(currentChosen.targetNodeId !== undefined ? { targetNodeId: currentChosen.targetNodeId } : {}),
      params: currentChosen.params,
      stateSignature: currentStableSig,
      ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}),
      ...(currentDecision.forEachAction === "return_to_source" ? { isDrillDownReturn: true } : {})
    });
    if (verdict.allowed) {
      return {
        resolved: true,
        decision: currentDecision,
        chosen: currentChosen,
        isSafeProbe,
        isDisclosureProbe,
        probeKind,
        activeProbeGoal,
        effectiveVisitedIds,
        extraReasoningDecisions,
        usedGapFallback,
        ...(currentGapResolution !== undefined ? { gapResolution: currentGapResolution } : {})
      };
    }
  }

  return refuse();
}
