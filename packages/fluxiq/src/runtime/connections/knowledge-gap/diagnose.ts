import type {
  ConditionClause,
  ContrastiveRunnerUp,
  FactAtom,
  GoalSpec,
  KnowledgeGap,
  KnowledgeGapKind,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { selectSafeProbeCandidate } from "./safe-prober.ts";
import type { DiagnoseKnowledgeGapInput } from "./types.ts";

const GROUNDING_PREDICATES = new Set<string>([
  "phrase_concept",
  "text_tokens",
  "matches_query",
  "parsed_currency",
  "parsed_rating",
  "parsed_percent",
  "parsed_count",
  "parsed_date",
  "parsed_datetime",
  "parsed_country",
  "parsed_region",
  "parsed_file_extension"
]);

const EMPTY_TRIED_PROBES: ReadonlySet<string> = new Set<string>();

function hasStructuralStateChange(diff: ViewStateDiff): boolean {
  return (
    diff.nodesAdded.length > 0 ||
    diff.nodesRemoved.length > 0 ||
    diff.attrsChanged.length > 0 ||
    diff.contextChanged.length > 0
  );
}

function extractPrimaryGoalAtom(goal: GoalSpec): FactAtom | undefined {
  switch (goal.kind) {
    case "achieve_facts":
      return goal.facts[0]?.atom;
    case "extract_data":
      return goal.fromPattern;
    case "sequence":
      return goal.steps[0] !== undefined ? extractPrimaryGoalAtom(goal.steps[0]) : undefined;
    case "any_of":
      return goal.alternatives[0] !== undefined
        ? extractPrimaryGoalAtom(goal.alternatives[0])
        : undefined;
  }
}

function collectGoalPredicates(goal: GoalSpec, target: Set<string>): void {
  switch (goal.kind) {
    case "achieve_facts":
      for (const clause of goal.facts) {
        target.add(clause.atom.predicate);
      }
      break;
    case "extract_data":
      if (goal.fromPattern !== undefined) {
        target.add(goal.fromPattern.predicate);
      }
      break;
    case "sequence":
      for (const step of goal.steps) {
        collectGoalPredicates(step, target);
      }
      break;
    case "any_of":
      for (const alt of goal.alternatives) {
        collectGoalPredicates(alt, target);
      }
      break;
  }
}

function hasMissingGroundingInGoal(input: DiagnoseKnowledgeGapInput): boolean {
  const predicates = new Set<string>();
  collectGoalPredicates(input.goal, predicates);
  for (const predicate of predicates) {
    if (!GROUNDING_PREDICATES.has(predicate)) continue;
    const obsCount = input.workingMemory.observationsByPredicate.get(predicate)?.length ?? 0;
    const derivedCount = input.inferenceState.derivedFactsByPredicate.get(predicate)?.length ?? 0;
    if (obsCount === 0 && derivedCount === 0) {
      return true;
    }
  }
  return false;
}

function hasUnmodeledAvailableAction(input: DiagnoseKnowledgeGapInput): boolean {
  const kb = input.inferenceState.kb;
  const modeledActions = new Set<string>();
  for (const rule of kb.transitionRules) {
    modeledActions.add(rule.do.action);
  }

  for (const node of input.workingMemory.nodes.values()) {
    if (node.attributes.disabled === true) continue;
    for (const actionName of node.actions) {
      if (modeledActions.has(actionName)) continue;
      const decl = input.environment?.actions[actionName];
      if (decl?.explorable === true || modeledActions.size > 0) {
        return true;
      }
    }
  }
  return false;
}

function classifyGapKind(
  input: DiagnoseKnowledgeGapInput,
  runnerUps: readonly ContrastiveRunnerUp[]
): KnowledgeGapKind {
  if (input.unexpectedDiff !== undefined) {
    if (hasStructuralStateChange(input.unexpectedDiff)) {
      return "unexpected_transition";
    }
    if (
      input.unexpectedDiff.actionId !== undefined ||
      input.actionAttempted !== undefined
    ) {
      return "unknown_action_effect";
    }
  }

  if (runnerUps.some((entry) => entry.reason === "cycle_detected")) {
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

  if (unknownConditions.some((clause) => GROUNDING_PREDICATES.has(clause.atom.predicate))) {
    return "missing_entity_grounding";
  }

  if (
    unknownConditions.length > 0 ||
    runnerUps.some((entry) => entry.reason === "precondition_false")
  ) {
    return "precondition_blocked";
  }

  if (input.actionAttempted !== undefined) {
    return "unknown_action_effect";
  }

  if (hasMissingGroundingInGoal(input)) {
    return "missing_entity_grounding";
  }

  if (hasUnmodeledAvailableAction(input)) {
    return "unknown_action_effect";
  }

  return "missing_decomposition";
}

function buildGapSummary(
  kind: KnowledgeGapKind,
  goalLabel: string,
  actionAttemptedName: string | undefined
): string {
  switch (kind) {
    case "unexpected_transition":
      return `Unexpected state transition encountered while pursuing goal "${goalLabel}".`;
    case "unknown_action_effect":
      return actionAttemptedName !== undefined
        ? `Effect of action "${actionAttemptedName}" is unknown for goal "${goalLabel}".`
        : `Available actions in the current view have unmodeled effects for goal "${goalLabel}".`;
    case "missing_entity_grounding":
      return `Could not ground required target entities or concepts in the current view for goal "${goalLabel}".`;
    case "precondition_blocked":
      return `Candidate symbolic rules for goal "${goalLabel}" were blocked by unsatisfied or unknown preconditions.`;
    case "missing_decomposition":
      return `No symbolic rule or method decomposes goal "${goalLabel}" from the current state.`;
  }
}

/**
 * Diagnoses an open-world symbolic `KnowledgeGap` from the current goal, working memory,
 * inference state, optional contrastive proof tree, and optional unexpected state diff.
 */
export function diagnoseKnowledgeGap(input: DiagnoseKnowledgeGapInput): KnowledgeGap {
  const { goal, workingMemory, proofTree, unexpectedDiff, actionAttempted, environment } = input;
  const stepIndex = input.stepIndex ?? workingMemory.stepIndex;
  const detectedAtMs = input.detectedAtMs ?? workingMemory.observedAtMs;
  const runnerUps = proofTree?.runnerUps ?? [];

  const kind = classifyGapKind(input, runnerUps);

  const missingConditions: ConditionClause[] = [];
  for (const entry of runnerUps) {
    if (
      (entry.reason === "precondition_unknown" || entry.reason === "precondition_false") &&
      entry.failedConditions !== undefined
    ) {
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

  const goalAtom = extractPrimaryGoalAtom(goal);
  const goalLabel = goal.id ?? goal.kind;
  const observedDiff =
    unexpectedDiff ??
    (kind === "unexpected_transition" ? workingMemory.diffFromPrevious : undefined);

  const recoverableBySafeProbe =
    environment !== undefined
      ? selectSafeProbeCandidate({
          environment,
          workingMemory,
          triedProbeKeys: EMPTY_TRIED_PROBES,
          knowledgeBase: input.inferenceState.kb
        }) !== undefined
      : undefined;

  return {
    id: `gap_${String(stepIndex)}_${workingMemory.snapshotId}`,
    kind,
    stepIndex,
    snapshotId: workingMemory.snapshotId,
    detectedAtMs,
    summary: buildGapSummary(kind, goalLabel, actionAttempted?.action ?? unexpectedDiff?.actionId),
    ...(goalAtom !== undefined ? { goal: goalAtom } : {}),
    ...(missingConditions.length > 0 ? { missingConditions } : {}),
    ...(candidateRuleIds.length > 0 ? { candidateRuleIds } : {}),
    ...(candidateNodeIds.length > 0 ? { candidateNodeIds } : {}),
    ...(actionAttempted !== undefined ? { actionAttempted } : {}),
    ...(observedDiff !== undefined ? { observedDiff } : {}),
    ...(proofTree !== undefined ? { proofTreeId: proofTree.id } : {}),
    ...(recoverableBySafeProbe !== undefined ? { recoverableBySafeProbe } : {})
  };
}
