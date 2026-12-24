import type {
  ConditionClause,
  ContrastiveRunnerUp,
  FactAtom,
  GoalSpec,
  KnowledgeGap,
  KnowledgeGapKind
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";

function classifyKnowledgeGap(
  runnerUps: readonly ContrastiveRunnerUp[],
  sawCycle: boolean
): KnowledgeGapKind {
  if (sawCycle && runnerUps.some((entry) => entry.reason === "cycle_detected")) {
    return "unexpected_transition";
  }
  if (
    runnerUps.some(
      (entry) => entry.reason === "blocked_by_safety" || entry.reason === "needs_refinement"
    )
  ) {
    return "precondition_blocked";
  }
  const unknownConditions = runnerUps
    .filter((entry) => entry.reason === "precondition_unknown")
    .flatMap((entry) => entry.failedConditions ?? []);
  if (
    unknownConditions.some(
      (clause) =>
        clause.atom.predicate === "phrase_concept" ||
        clause.atom.predicate === "text_tokens" ||
        clause.atom.predicate === "matches_query"
    )
  ) {
    return "missing_entity_grounding";
  }
  if (unknownConditions.length > 0) {
    return "precondition_blocked";
  }
  return "missing_decomposition";
}

function hasExplorableActionInView(
  workingMemory: WorkingMemoryState,
  environment: Environment | undefined
): boolean {
  if (environment === undefined) return false;
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.disabled === true) continue;
    for (const actionName of node.actions) {
      const decl = environment.actions[actionName];
      if (decl?.explorable === true && decl.lasting === undefined) {
        return true;
      }
    }
  }
  return false;
}

/** Builds a structured open-world `KnowledgeGap` when no valid symbolic candidate exists. */
export function buildKnowledgeGap(params: {
  readonly workingMemory: WorkingMemoryState;
  readonly activeGoal: GoalSpec;
  readonly runnerUps: readonly ContrastiveRunnerUp[];
  readonly sawCycle: boolean;
  readonly proofTreeId: string;
  readonly decidedAtMs: number;
  readonly environment: Environment | undefined;
}): KnowledgeGap {
  const { workingMemory, activeGoal, runnerUps, sawCycle, proofTreeId, decidedAtMs, environment } =
    params;
  const kind = classifyKnowledgeGap(runnerUps, sawCycle);
  const missingConditions: ConditionClause[] = [];
  for (const entry of runnerUps) {
    if (entry.reason === "precondition_unknown" && entry.failedConditions !== undefined) {
      for (const clause of entry.failedConditions) {
        missingConditions.push(clause);
      }
    }
  }

  const candidateRuleIds = [...new Set(runnerUps.map((entry) => entry.ruleId))].sort(
    compareCodeUnits
  );
  const candidateNodeIds = [...workingMemory.nodes.values()]
    .filter((node) => node.actions.length > 0 && node.attributes.disabled !== true)
    .map((node) => node.nodeId)
    .sort(compareCodeUnits);

  const goalAtom: FactAtom | undefined =
    activeGoal.kind === "achieve_facts"
      ? activeGoal.facts[0]?.atom
      : activeGoal.kind === "extract_data"
        ? activeGoal.fromPattern
        : undefined;

  const summary = sawCycle
    ? `All matching symbolic rules for goal "${activeGoal.id ?? activeGoal.kind}" were blocked by cycle detection.`
    : `No applicable symbolic rule could advance goal "${activeGoal.id ?? activeGoal.kind}" (${kind}).`;

  return {
    id: `gap_${String(workingMemory.stepIndex)}_${workingMemory.snapshotId}`,
    kind,
    stepIndex: workingMemory.stepIndex,
    snapshotId: workingMemory.snapshotId,
    detectedAtMs: decidedAtMs,
    summary,
    ...(goalAtom !== undefined ? { goal: goalAtom } : {}),
    ...(missingConditions.length > 0 ? { missingConditions } : {}),
    ...(candidateRuleIds.length > 0 ? { candidateRuleIds } : {}),
    ...(candidateNodeIds.length > 0 ? { candidateNodeIds } : {}),
    proofTreeId,
    recoverableBySafeProbe: hasExplorableActionInView(workingMemory, environment)
  };
}
