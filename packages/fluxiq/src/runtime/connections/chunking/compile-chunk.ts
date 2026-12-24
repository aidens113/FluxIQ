import { methodRuleSchema, serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  DerivationStep,
  FactAtom,
  FactTerm,
  GoalSpec,
  MethodRule,
  MethodStep,
  RuleProvenance,
  TransitionActionSpec
} from "@fluxiq/contracts/connections";
import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";
import { buildAtomKey } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import {
  buildPrimitiveInputEntries,
  extractGoalAtomAndVerify,
  extractInitialGuardClauses,
  generalizeValueTerm,
  resolveTargetVariableName,
  variableTerm
} from "./generalize.ts";
import type { WinningStepRecord } from "./generalize.ts";
import type {
  ChunkCompilationInput,
  ChunkCompilationResult,
  ChunkParameterBinding
} from "./types.ts";

const CHUNK_ID_HEX_CHARS = 8;

function collectLineageFromDerivation(
  step: DerivationStep,
  derivedFromRules: Set<string>,
  derivedFromObservationIds: Set<string>
): void {
  if (
    step.kind === "fact_rule" ||
    step.kind === "transition_rule" ||
    step.kind === "method_rule"
  ) {
    derivedFromRules.add(step.sourceId);
  } else if (step.kind === "observation") {
    derivedFromObservationIds.add(step.sourceId);
  }

  if (step.children !== undefined) {
    for (const child of step.children) {
      collectLineageFromDerivation(child, derivedFromRules, derivedFromObservationIds);
    }
  }
}

function collectFallbackObservationIds(
  workingMemories: readonly WorkingMemoryState[],
  winningSteps: readonly WinningStepRecord[],
  derivedFromObservationIds: Set<string>
): void {
  for (let index = 0; index < winningSteps.length; index += 1) {
    const step = winningSteps[index];
    const wm = workingMemories[index];
    if (step === undefined || wm === undefined) continue;
    const targetNodeId =
      step.action.target?.kind === "nodeId" ? step.action.target.nodeId : undefined;
    if (targetNodeId !== undefined) {
      for (const obs of wm.observationsByNodeId.get(targetNodeId) ?? []) {
        derivedFromObservationIds.add(obs.id);
      }
    }
  }
}

function computeAverageLinguisticStrength(winningSteps: readonly WinningStepRecord[]): number {
  let sum = 0;
  let total = 0;
  for (const step of winningSteps) {
    const strength = step.winner.scoreBreakdown.provenance.linguisticMatchStrength;
    if (Number.isFinite(strength)) {
      sum += strength;
      total += 1;
    }
  }
  if (total === 0) return 1;
  const average = sum / total;
  if (average <= 0) return 0;
  if (average >= 1) return 1;
  return Math.round(average * 10_000) / 10_000;
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "method";
}

function buildDeterministicChunkId(
  goal: GoalSpec,
  goalAtom: FactAtom,
  whenClauses: readonly ConditionClause[],
  steps: readonly MethodStep[]
): string {
  const digest = environmentNodeKeyDigest([
    buildAtomKey(goalAtom),
    serializeCanonicalJson(whenClauses),
    serializeCanonicalJson(steps)
  ]).slice(0, CHUNK_ID_HEX_CHARS);
  const slug = sanitizeSlug(goal.id ?? goalAtom.predicate);
  return `chunk.l2_5.${slug}.${digest}`;
}

/**
 * Compresses a verified multi-step symbolic run trace into ONE reusable parameterized
 * `MethodRule` chunk with generalized `$var` input bindings, shared entry preconditions,
 * ordered `MethodStep[]`, goal `verify` postconditions, and full expandable `MethodLineage`.
 */
export function compileTraceToMethodRule(
  input: ChunkCompilationInput
): ChunkCompilationResult {
  const preferredSelectVar = input.goal.select?.targetVar;
  const winningSteps: WinningStepRecord[] = [];

  for (const tree of input.proofTrees) {
    if (tree.winner?.action === undefined) continue;
    const stepOrder = winningSteps.length;
    const targetVarName = resolveTargetVariableName(
      tree.winner,
      tree.winner.action,
      stepOrder === 0 ? preferredSelectVar : undefined,
      stepOrder
    );
    winningSteps.push({
      tree,
      winner: tree.winner,
      action: tree.winner.action,
      ...(targetVarName !== undefined ? { targetVarName } : {})
    });
  }

  if (winningSteps.length === 0) {
    throw new Error(
      "chunking.empty_action_trace: cannot compile MethodRule without winning action decisions."
    );
  }

  const inputEntries = buildPrimitiveInputEntries(input.goal);
  const recordedParams = new Map<string, ChunkParameterBinding>();
  const entryInputKeys: string[] = [];
  const steps: MethodStep[] = [];

  for (let index = 0; index < winningSteps.length; index += 1) {
    const step = winningSteps[index]!;
    const targetNodeId =
      step.action.target?.kind === "nodeId" ? step.action.target.nodeId : undefined;

    const generalizedTarget: FactTerm | undefined =
      step.action.target === undefined
        ? undefined
        : step.targetVarName !== undefined
          ? variableTerm(step.targetVarName, "nodeId")
          : generalizeValueTerm(
              step.action.target,
              inputEntries,
              recordedParams,
              step.winner.bindings,
              targetNodeId,
              step.targetVarName
            ).term;

    let generalizedParams: Record<string, FactTerm> | undefined;
    if (step.action.params !== undefined) {
      const paramKeys = Object.keys(step.action.params).sort(compareCodeUnits);
      if (paramKeys.length > 0) {
        generalizedParams = {};
        for (const key of paramKeys) {
          const rawTerm = step.action.params[key];
          if (rawTerm === undefined) continue;
          const generalized = generalizeValueTerm(
            rawTerm,
            inputEntries,
            recordedParams,
            step.winner.bindings,
            targetNodeId,
            step.targetVarName
          );
          generalizedParams[key] = generalized.term;
          if (
            index === 0 &&
            generalized.matchedInputKey !== undefined &&
            !entryInputKeys.includes(generalized.matchedInputKey)
          ) {
            entryInputKeys.push(generalized.matchedInputKey);
          }
        }
      }
    }

    const actionSpec: TransitionActionSpec = {
      action: step.action.action,
      ...(generalizedTarget !== undefined ? { target: generalizedTarget } : {}),
      ...(generalizedParams !== undefined ? { params: generalizedParams } : {})
    };

    steps.push({
      kind: "action",
      action: actionSpec,
      ruleId: step.winner.ruleId
    });
  }

  const { goalAtom, verify } = extractGoalAtomAndVerify(input.goal, inputEntries, recordedParams);

  const whenClauses = extractInitialGuardClauses({
    winningSteps,
    kb: input.kb,
    entryWorkingMemory: input.workingMemories[0],
    entryInputKeys,
    inputEntries,
    recordedParams
  });

  const derivedFromRulesSet = new Set<string>();
  const derivedFromObservationIdsSet = new Set<string>();
  for (const tree of input.proofTrees) {
    if (tree.winner !== undefined) {
      derivedFromRulesSet.add(tree.winner.ruleId);
    }
    for (const drv of tree.derivation) {
      collectLineageFromDerivation(drv, derivedFromRulesSet, derivedFromObservationIdsSet);
    }
  }

  if (derivedFromObservationIdsSet.size === 0) {
    collectFallbackObservationIds(input.workingMemories, winningSteps, derivedFromObservationIdsSet);
  }

  const derivedFromRules = [...derivedFromRulesSet];
  const derivedFromObservationIds = [...derivedFromObservationIdsSet];

  let latestTimestampMs = 0;
  for (const tree of input.proofTrees) {
    if (tree.decidedAtMs > latestTimestampMs) {
      latestTimestampMs = tree.decidedAtMs;
    }
  }
  for (const wm of input.workingMemories) {
    if (wm.observedAtMs > latestTimestampMs) {
      latestTimestampMs = wm.observedAtMs;
    }
  }
  const createdAtMs = input.createdAtMs ?? latestTimestampMs;

  const distinctEnvIds = new Set<string>();
  for (const wm of input.workingMemories) {
    distinctEnvIds.add(wm.environmentId);
  }

  const supportIds = input.proofTrees.map((tree) => tree.id);
  const provenance: RuleProvenance = {
    supportCount: winningSteps.length,
    distinctContextCount: distinctEnvIds.size > 0 ? distinctEnvIds.size : 1,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity: whenClauses.length + steps.length,
    recencyMs: createdAtMs,
    linguisticMatchStrength: computeAverageLinguisticStrength(winningSteps),
    supportIds,
    logicalCounterexampleIds: [],
    source: input.source ?? "chunking.compileTraceToMethodRule",
    updatedAtMs: createdAtMs
  };

  const chunkId =
    input.chunkId ?? buildDeterministicChunkId(input.goal, goalAtom, whenClauses, steps);
  const chunkName =
    input.name ?? `Compiled chunk for ${input.goal.id ?? goalAtom.predicate}`;
  const chunkDescription =
    input.description ??
    `Soar-style MethodRule chunk compressed from ${String(winningSteps.length)} verified steps.`;

  const candidateChunk: MethodRule = {
    kind: "method",
    id: chunkId,
    name: chunkName,
    description: chunkDescription,
    layer: input.layer ?? "l2_5_workspace",
    evidenceGrade: input.evidenceGrade ?? "validated",
    provenance,
    goal: goalAtom,
    when: whenClauses,
    steps,
    verify,
    lineage: {
      derivedFromRules,
      derivedFromObservationIds,
      ...(input.compiledFlowId !== undefined ? { compiledFlowId: input.compiledFlowId } : {}),
      createdAtMs
    },
    enabled: true
  };

  const validatedChunk = methodRuleSchema.parse(candidateChunk);

  return {
    chunk: validatedChunk,
    parameterBindings: [...recordedParams.values()],
    derivedFromRules,
    derivedFromObservationIds,
    actionStepCount: winningSteps.length
  };
}
