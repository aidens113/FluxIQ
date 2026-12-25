import {
  serializeCanonicalJson,
  transitionRuleSchema,
  type ActionSafetyLevel,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type KnowledgeLayer,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import {
  isEnvironmentNodeAttributeShown,
  type Environment
} from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import {
  deriveActionSpec,
  deriveCommonExpectations,
  isExposedNonSecretAttribute,
  TARGET_VAR_TERM
} from "./expectation-induction.ts";
import { classifyExecutionOutcome } from "./fault-classifier.ts";
import {
  canonicalizeRelationalClauses,
  isClauseSetConnected,
  relationalClauseKey,
  relationalClausesSubsume,
  relationalTermsMatch,
  type RelationalHypothesisTemplate
} from "./mdl-abstraction.ts";
import type { ObservedTransitionSample } from "./types.ts";

export {
  extractMdlPredicateAbstractions,
  type MdlAbstractionOptions,
  type MdlAbstractionResult,
  type MdlPredicateAbstraction
} from "./mdl-abstraction.ts";

/** Bounded relational hypothesis predicates permitted during counterexample-guided ILP. */
export const RELATIONAL_ILP_PREDICATES: readonly string[] = [
  "child_of",
  "inside",
  "adjacent_to",
  "occludes",
  "depth_order",
  "approaching",
  "reference_frame",
  "lifecycle_state",
  "affords",
  "node_attr",
  "phrase_concept"
] as const;

const BINARY_ENTITY_RELATIONS = new Set<string>([
  "child_of",
  "inside",
  "adjacent_to",
  "occludes",
  "depth_order",
  "approaching"
]);

const SAFETY_RANK: Readonly<Record<ActionSafetyLevel, number>> = {
  read_only: 0,
  reversible: 1,
  lasting: 2
};

const DEFAULT_MAX_BODY_LITERALS = 4;
const DEFAULT_MAX_VARIABLES = 3;

/** Input parameters for Popper-inspired counterexample-guided relational rule induction. */
export type RelationalIlpInput = {
  readonly ruleId: string;
  readonly action: string;
  readonly positiveSamples: readonly ObservedTransitionSample[];
  readonly counterexamples: readonly ObservedTransitionSample[];
  readonly environment: Environment;
  readonly layer?: KnowledgeLayer;
  readonly maxBodyLiterals?: number;
  readonly maxVariables?: number;
  readonly allowedPredicates?: readonly string[];
  /** Predicates guaranteed complete if unknown-truth guards were ever inspected. */
  readonly completePredicates?: readonly string[];
  /** Lower safety bound that induced rules are forbidden from weakening. */
  readonly minSafety?: ActionSafetyLevel;
  readonly name?: string;
  readonly description?: string;
  readonly source?: string;
  readonly nowMs?: number;
};

/** Search and constraint-pruning telemetry reported by `induceRelationalRule`. */
export type RelationalIlpStats = {
  readonly candidatesGenerated: number;
  readonly candidatesEvaluated: number;
  readonly prunedBySpecialization: number;
  readonly prunedByGeneralization: number;
  readonly specializationConstraints: number;
  readonly generalizationConstraints: number;
};

/** Result of deterministic Popper-inspired relational rule induction. */
export type RelationalIlpResult = {
  readonly ok: boolean;
  readonly rule?: TransitionRule;
  readonly bodyClauses: readonly ConditionClause[];
  readonly positiveSampleIds: readonly string[];
  readonly counterexampleSampleIds: readonly string[];
  readonly ignoredFaultSampleIds: readonly string[];
  readonly stats: RelationalIlpStats;
  readonly reasons: readonly string[];
};

type SampleFactIndex = {
  readonly sample: ObservedTransitionSample;
  readonly factsByPredicate: ReadonlyMap<string, readonly FactAtom[]>;
};

function deriveSafeActionSafety(
  environment: Environment,
  actionName: string,
  minSafety?: ActionSafetyLevel
): ActionSafetyLevel {
  const declaration = environment.actions[actionName];
  const declared: ActionSafetyLevel =
    declaration === undefined || declaration.lasting !== undefined
      ? "lasting"
      : declaration.returns === "data"
        ? "read_only"
        : "reversible";
  return minSafety !== undefined && SAFETY_RANK[minSafety] > SAFETY_RANK[declared]
    ? minSafety
    : declared;
}

function isSafeRelationalAtom(atom: FactAtom, environment: Environment): boolean {
  if (atom.predicate === "node_attr") {
    const attrArg = atom.args[1];
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string") return false;
    if (!isExposedNonSecretAttribute(environment, attrArg.value)) return false;
    const decl = environment.attributes[attrArg.value];
    return decl !== undefined && isEnvironmentNodeAttributeShown(decl);
  }
  if (atom.predicate === "offers_action") {
    const actionArg = atom.args[1];
    if (actionArg?.kind !== "literal" || typeof actionArg.value !== "string") return false;
    return Object.hasOwn(environment.actions, actionArg.value);
  }
  return true;
}

function buildSampleFactIndex(
  sample: ObservedTransitionSample,
  allowedPredicates: ReadonlySet<string>,
  environment: Environment
): SampleFactIndex {
  const byPred = new Map<string, FactAtom[]>();
  const seen = new Set<string>();

  const pushAtom = (atom: FactAtom): void => {
    if (!allowedPredicates.has(atom.predicate)) return;
    if (!isSafeRelationalAtom(atom, environment)) return;
    const key = serializeCanonicalJson(atom);
    if (seen.has(key)) return;
    seen.add(key);
    const list = byPred.get(atom.predicate);
    if (list !== undefined) list.push(atom);
    else byPred.set(atom.predicate, [atom]);
  };

  for (const obs of sample.beforeObservations) {
    if (obs.truth === "true") pushAtom({ predicate: obs.predicate, args: [...obs.args] });
  }
  for (const fact of sample.beforeFacts ?? []) pushAtom(fact);

  return { sample, factsByPredicate: byPred };
}

function sampleSatisfiesClauses(
  index: SampleFactIndex,
  clauses: readonly ConditionClause[]
): boolean {
  const initialBinding = new Map<string, FactTerm>();
  if (index.sample.targetNodeId !== undefined) {
    initialBinding.set("$target", { kind: "nodeId", nodeId: index.sample.targetNodeId });
  }

  const ordered = [...clauses].sort(
    (left, right) =>
      (index.factsByPredicate.get(left.atom.predicate)?.length ?? 0) -
      (index.factsByPredicate.get(right.atom.predicate)?.length ?? 0)
  );

  function backtrack(clauseIdx: number, binding: Map<string, FactTerm>): boolean {
    if (clauseIdx >= ordered.length) return true;
    const clause = ordered[clauseIdx]!;
    const candidates = index.factsByPredicate.get(clause.atom.predicate);
    if (candidates === undefined || candidates.length === 0) return false;

    for (const fact of candidates) {
      if (fact.args.length !== clause.atom.args.length) continue;
      const nextBinding = new Map(binding);
      let ok = true;
      for (let i = 0; i < fact.args.length; i += 1) {
        if (!relationalTermsMatch(clause.atom.args[i]!, fact.args[i]!, nextBinding)) {
          ok = false;
          break;
        }
      }
      if (ok && backtrack(clauseIdx + 1, nextBinding)) return true;
    }
    return false;
  }

  return backtrack(0, initialBinding);
}

function extractSeedLiteralPool(
  seed: SampleFactIndex,
  maxVariables: number
): readonly ConditionClause[] {
  const targetId = seed.sample.targetNodeId;
  const maxAuxNodes = Math.max(0, maxVariables - (targetId !== undefined ? 1 : 0));
  const reachableNodes = new Set<string>(targetId !== undefined ? [targetId] : []);
  const queue: string[] = targetId !== undefined ? [targetId] : [];
  const auxOrder: string[] = [];

  while (queue.length > 0 && auxOrder.length < maxAuxNodes * 3) {
    const current = queue.shift()!;
    for (const relPred of BINARY_ENTITY_RELATIONS) {
      for (const fact of seed.factsByPredicate.get(relPred) ?? []) {
        const arg0 = fact.args[0];
        const arg1 = fact.args[1];
        if (arg0?.kind !== "nodeId" || arg1?.kind !== "nodeId") continue;
        const neighbor =
          arg0.nodeId === current ? arg1.nodeId : arg1.nodeId === current ? arg0.nodeId : undefined;
        if (neighbor !== undefined && !reachableNodes.has(neighbor)) {
          reachableNodes.add(neighbor);
          auxOrder.push(neighbor);
          queue.push(neighbor);
        }
      }
    }
  }

  if (targetId === undefined) {
    for (const pred of [...seed.factsByPredicate.keys()].sort(compareCodeUnits)) {
      for (const fact of seed.factsByPredicate.get(pred) ?? []) {
        for (const arg of fact.args) {
          if (arg.kind === "nodeId" && !reachableNodes.has(arg.nodeId)) {
            reachableNodes.add(arg.nodeId);
            auxOrder.push(arg.nodeId);
          }
        }
      }
    }
  }

  auxOrder.sort(compareCodeUnits);
  const nodeToVar = new Map<string, FactTerm>();
  if (targetId !== undefined) nodeToVar.set(targetId, TARGET_VAR_TERM);
  auxOrder.forEach((nodeId, idx) =>
    nodeToVar.set(nodeId, { kind: "variable", name: `$n${String(idx + 1)}`, valueType: "nodeId" })
  );

  const poolByKey = new Map<string, ConditionClause>();
  for (const pred of [...seed.factsByPredicate.keys()].sort(compareCodeUnits)) {
    for (const fact of seed.factsByPredicate.get(pred) ?? []) {
      const args: FactTerm[] = [];
      let skip = false;
      for (const arg of fact.args) {
        if (arg.kind === "nodeId") {
          const mapped = nodeToVar.get(arg.nodeId);
          if (mapped === undefined) {
            skip = true;
            break;
          }
          args.push(mapped);
        } else {
          args.push(arg);
        }
      }
      if (skip) continue;
      const clause: ConditionClause = { atom: { predicate: fact.predicate, args }, expectedTruth: "true" };
      poolByKey.set(relationalClauseKey(clause), clause);
    }
  }

  return [...poolByKey.entries()]
    .sort((left, right) => compareCodeUnits(left[0], right[0]))
    .map(([, clause]) => clause);
}

/**
 * Deterministic Popper-inspired counterexample-guided relational ILP loop:
 * - Searches candidate conjunctive rules in canonical order `(literalCount ASC, variableCount ASC, canonicalKey ASC)`.
 * - Covering a `logical_counterexample` adds a specialization constraint pruning the rule and strictly more general candidates.
 * - Missing a `positive` sample adds a generalization constraint pruning the rule and strictly more specific candidates.
 * - Never emits `expectedTruth: "unknown"` over incomplete predicates, strips unexposed/secret attributes, and never weakens `safety`.
 */
export function induceRelationalRule(input: RelationalIlpInput): RelationalIlpResult {
  const maxBodyLiterals = Math.max(1, Math.floor(input.maxBodyLiterals ?? DEFAULT_MAX_BODY_LITERALS));
  const maxVariables = Math.max(1, Math.floor(input.maxVariables ?? DEFAULT_MAX_VARIABLES));
  const allowedPredicates = new Set<string>(input.allowedPredicates ?? RELATIONAL_ILP_PREDICATES);
  const ignoredFaultSampleIds: string[] = [];
  const positives: ObservedTransitionSample[] = [];
  const negatives: ObservedTransitionSample[] = [];

  for (const sample of input.positiveSamples) {
    const cls = classifyExecutionOutcome(sample);
    if (cls === "positive") positives.push(sample);
    else if (cls === "environment_fault") ignoredFaultSampleIds.push(sample.sampleId);
    else negatives.push(sample);
  }
  for (const sample of input.counterexamples) {
    const cls = classifyExecutionOutcome(sample);
    if (cls === "environment_fault") ignoredFaultSampleIds.push(sample.sampleId);
    else if (cls === "logical_counterexample") negatives.push(sample);
  }

  const stats = {
    candidatesGenerated: 0,
    candidatesEvaluated: 0,
    prunedBySpecialization: 0,
    prunedByGeneralization: 0,
    specializationConstraints: 0,
    generalizationConstraints: 0
  };

  if (positives.length === 0) {
    return {
      ok: false,
      bodyClauses: [],
      positiveSampleIds: [],
      counterexampleSampleIds: negatives.map((s) => s.sampleId),
      ignoredFaultSampleIds,
      stats,
      reasons: ["No positive samples supplied to relational ILP."]
    };
  }
  if (!Object.hasOwn(input.environment.actions, input.action)) {
    return {
      ok: false,
      bodyClauses: [],
      positiveSampleIds: positives.map((s) => s.sampleId),
      counterexampleSampleIds: negatives.map((s) => s.sampleId),
      ignoredFaultSampleIds,
      stats,
      reasons: [`Action "${input.action}" is not declared on environment "${input.environment.id}".`]
    };
  }

  const posIndices = positives.map((sample) => buildSampleFactIndex(sample, allowedPredicates, input.environment));
  const negIndices = negatives.map((sample) => buildSampleFactIndex(sample, allowedPredicates, input.environment));
  const hasTarget = positives.every((s) => s.targetNodeId !== undefined);
  const pool = extractSeedLiteralPool(posIndices[0]!, maxVariables);
  const completePredSet = new Set<string>(input.completePredicates ?? []);
  const tooGeneralConstraints: Array<readonly ConditionClause[]> = [];
  const tooSpecificConstraints: Array<readonly ConditionClause[]> = [];
  const seenKeys = new Set<string>();

  const isPruned = (clauses: readonly ConditionClause[]): "specialization" | "generalization" | undefined => {
    if (tooGeneralConstraints.some((specific) => relationalClausesSubsume(clauses, specific))) return "specialization";
    if (tooSpecificConstraints.some((general) => relationalClausesSubsume(general, clauses))) return "generalization";
    return undefined;
  };

  let winner: RelationalHypothesisTemplate | undefined;
  for (let size = 1; size <= Math.min(maxBodyLiterals, pool.length); size += 1) {
    const levelByKey = new Map<string, RelationalHypothesisTemplate>();
    const buildLevel = (startIdx: number, chosen: ConditionClause[]): void => {
      if (chosen.length === size) {
        if (!isClauseSetConnected(chosen, hasTarget)) return;
        const template = canonicalizeRelationalClauses(chosen, hasTarget);
        if (template.variableCount > maxVariables) return;
        if (
          template.clauses.some(
            (clause) =>
              clause.expectedTruth === "unknown" && !completePredSet.has(clause.atom.predicate)
          )
        ) {
          return;
        }
        if (!seenKeys.has(template.canonicalKey) && !levelByKey.has(template.canonicalKey)) {
          levelByKey.set(template.canonicalKey, template);
        }
        return;
      }
      const remaining = size - chosen.length;
      for (let i = startIdx; i <= pool.length - remaining; i += 1) {
        chosen.push(pool[i]!);
        buildLevel(i + 1, chosen);
        chosen.pop();
      }
    };
    buildLevel(0, []);

    const orderedCandidates = [...levelByKey.values()].sort((left, right) =>
      left.literalCount !== right.literalCount
        ? left.literalCount - right.literalCount
        : left.variableCount !== right.variableCount
          ? left.variableCount - right.variableCount
          : compareCodeUnits(left.canonicalKey, right.canonicalKey)
    );

    for (const candidate of orderedCandidates) {
      stats.candidatesGenerated += 1;
      seenKeys.add(candidate.canonicalKey);
      const pruneReason = isPruned(candidate.clauses);
      if (pruneReason === "specialization") {
        stats.prunedBySpecialization += 1;
        continue;
      }
      if (pruneReason === "generalization") {
        stats.prunedByGeneralization += 1;
        continue;
      }
      stats.candidatesEvaluated += 1;

      if (!posIndices.every((idx) => sampleSatisfiesClauses(idx, candidate.clauses))) {
        tooSpecificConstraints.push(candidate.clauses);
        stats.generalizationConstraints += 1;
        continue;
      }
      if (negIndices.some((idx) => sampleSatisfiesClauses(idx, candidate.clauses))) {
        tooGeneralConstraints.push(candidate.clauses);
        stats.specializationConstraints += 1;
        continue;
      }
      winner = candidate;
      break;
    }
    if (winner !== undefined) break;
  }

  if (winner === undefined) {
    return {
      ok: false,
      bodyClauses: [],
      positiveSampleIds: positives.map((s) => s.sampleId),
      counterexampleSampleIds: negatives.map((s) => s.sampleId),
      ignoredFaultSampleIds,
      stats,
      reasons: [
        `No safe relational rule within maxBodyLiterals=${String(maxBodyLiterals)}, maxVariables=${String(maxVariables)} separated ${String(positives.length)} positive(s) from ${String(negatives.length)} counterexample(s).`
      ]
    };
  }

  const whenClauses: ConditionClause[] = hasTarget
    ? [
        {
          atom: { predicate: "offers_action", args: [TARGET_VAR_TERM, { kind: "literal", value: input.action }] },
          expectedTruth: "true"
        },
        ...winner.clauses
      ]
    : [...winner.clauses];

  const generalizedVars = new Map();
  const supportIds = [...new Set(positives.map((s) => s.sampleId))].sort(compareCodeUnits);
  const recencyMs = positives.reduce((latest, s) => Math.max(latest, s.observedAtMs ?? 0), input.nowMs ?? 0);
  const rule = transitionRuleSchema.parse({
    kind: "transition",
    id: input.ruleId,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    layer: input.layer ?? "l2_5_workspace",
    evidenceGrade: "hypothesis",
    provenance: {
      supportCount: supportIds.length,
      distinctContextCount: new Set(positives.map((s) => s.contextKey)).size,
      logicalCounterexampleCount: 0,
      environmentFaultCount: ignoredFaultSampleIds.length,
      specificity: whenClauses.length,
      recencyMs,
      linguisticMatchStrength: 0,
      supportIds,
      logicalCounterexampleIds: [],
      source: input.source ?? "learning.relational_ilp",
      updatedAtMs: input.nowMs ?? recencyMs
    },
    when: whenClauses,
    do: deriveActionSpec(input.action, positives, hasTarget, generalizedVars),
    expect: deriveCommonExpectations(positives, input.environment, hasTarget, generalizedVars),
    safety: deriveSafeActionSafety(input.environment, input.action, input.minSafety)
  });

  return {
    ok: true,
    rule,
    bodyClauses: winner.clauses,
    positiveSampleIds: supportIds,
    counterexampleSampleIds: negatives.map((s) => s.sampleId),
    ignoredFaultSampleIds,
    stats,
    reasons: [
      `Induced relational rule "${rule.id}" with ${String(winner.literalCount)} body literal(s) and ${String(winner.variableCount)} variable(s) after evaluating ${String(stats.candidatesEvaluated)} candidate(s) (pruned spec=${String(stats.prunedBySpecialization)}, gen=${String(stats.prunedByGeneralization)}).`
    ]
  };
}
