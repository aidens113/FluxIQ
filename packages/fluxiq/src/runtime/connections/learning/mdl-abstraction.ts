import {
  factRuleSchema,
  serializeCanonicalJson,
  type ConditionClause,
  type ConnectionRule,
  type FactRule,
  type FactTerm,
  type KnowledgeLayer
} from "@fluxiq/contracts/connections";
import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { TARGET_VAR_TERM } from "./expectation-induction.ts";

const DEFAULT_MIN_CONTEXTS = 2;
const DEFAULT_LITERAL_BITS = 12;
const DEFAULT_RULE_HEADER_BITS = 12;

/** Options controlling MDL-gated predicate abstraction extraction. */
export type MdlAbstractionOptions = {
  readonly minContexts?: number;
  readonly literalBits?: number;
  readonly ruleHeaderBits?: number;
  readonly layer?: KnowledgeLayer;
  readonly idPrefix?: string;
  readonly contextByRuleId?: ReadonlyMap<string, string>;
  readonly completePredicates?: readonly string[];
  readonly nowMs?: number;
};

/** One MDL-verified derived predicate rule minted from recurring connected subgraphs. */
export type MdlPredicateAbstraction = {
  readonly rule: FactRule;
  readonly patternKey: string;
  readonly matchedRuleIds: readonly string[];
  readonly distinctContextCount: number;
  readonly bitsSaved: number;
  readonly ruleCost: number;
  readonly netBitsSaved: number;
};

/** Result of running MDL-gated predicate abstraction across a rule corpus. */
export type MdlAbstractionResult = {
  readonly abstractions: readonly MdlPredicateAbstraction[];
  readonly patternsEvaluated: number;
  readonly rejectedForMdl: number;
};

/** Canonicalized conjunctive hypothesis template used by relational ILP and MDL abstraction. */
export type RelationalHypothesisTemplate = {
  readonly clauses: readonly ConditionClause[];
  readonly literalCount: number;
  readonly variableCount: number;
  readonly canonicalKey: string;
};

/** Computes a stable canonical key for a ConditionClause including `expectedTruth`. */
export function relationalClauseKey(clause: ConditionClause): string {
  return serializeCanonicalJson({
    predicate: clause.atom.predicate,
    args: clause.atom.args,
    expectedTruth: clause.expectedTruth ?? "true"
  });
}

/** Returns sorted unique variable names appearing across a clause list. */
export function collectClauseVariables(clauses: readonly ConditionClause[]): readonly string[] {
  const vars = new Set<string>();
  for (const clause of clauses) {
    for (const arg of clause.atom.args) {
      if (arg.kind === "variable") vars.add(arg.name);
    }
  }
  return [...vars].sort(compareCodeUnits);
}

/**
 * Verifies that all variables in `clauses` form a single connected join graph.
 * When `anchorTarget` is true, any clause set containing variables must anchor to `$target`.
 */
export function isClauseSetConnected(
  clauses: readonly ConditionClause[],
  anchorTarget: boolean
): boolean {
  if (clauses.length === 0) return false;
  const allVars = collectClauseVariables(clauses);
  if (allVars.length === 0) return true;
  if (anchorTarget && !allVars.includes("$target")) return false;

  const root = anchorTarget ? "$target" : allVars[0]!;
  const adj = new Map<string, Set<string>>();
  for (const v of allVars) adj.set(v, new Set<string>());

  for (const clause of clauses) {
    const clauseVars = clause.atom.args
      .filter((arg): arg is Extract<FactTerm, { kind: "variable" }> => arg.kind === "variable")
      .map((arg) => arg.name);
    for (let i = 0; i < clauseVars.length; i += 1) {
      for (let j = i + 1; j < clauseVars.length; j += 1) {
        adj.get(clauseVars[i]!)?.add(clauseVars[j]!);
        adj.get(clauseVars[j]!)?.add(clauseVars[i]!);
      }
    }
  }

  const visited = new Set<string>([root]);
  const queue = [root];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited.size === allVars.length;
}

/** Renames variables canonically by first occurrence so isomorphic patterns share one key. */
export function canonicalizeRelationalClauses(
  clauses: readonly ConditionClause[],
  preserveTargetVar: boolean
): RelationalHypothesisTemplate {
  const roughSorted = [...clauses].sort((left, right) => {
    const predDiff = compareCodeUnits(left.atom.predicate, right.atom.predicate);
    if (predDiff !== 0) return predDiff;
    const lenDiff = left.atom.args.length - right.atom.args.length;
    if (lenDiff !== 0) return lenDiff;
    const shape = (args: readonly FactTerm[]) =>
      args
        .map((arg) =>
          arg.kind === "variable"
            ? preserveTargetVar && arg.name === "$target"
              ? "$target"
              : "$var"
            : serializeCanonicalJson(arg)
        )
        .join(",");
    return compareCodeUnits(shape(left.atom.args), shape(right.atom.args));
  });

  const rename = new Map<string, string>();
  let nextAuxIndex = 1;

  const renamed = roughSorted.map((clause) => ({
    atom: {
      predicate: clause.atom.predicate,
      args: clause.atom.args.map((arg): FactTerm => {
        if (arg.kind !== "variable") return arg;
        if (preserveTargetVar && arg.name === "$target") {
          return { kind: "variable", name: "$target", valueType: "nodeId" };
        }
        let mapped = rename.get(arg.name);
        if (mapped === undefined) {
          mapped = preserveTargetVar ? `$e${String(nextAuxIndex)}` : `$v${String(nextAuxIndex - 1)}`;
          nextAuxIndex += 1;
          rename.set(arg.name, mapped);
        }
        return arg.valueType !== undefined
          ? { kind: "variable", name: mapped, valueType: arg.valueType }
          : { kind: "variable", name: mapped };
      })
    },
    expectedTruth: clause.expectedTruth ?? "true"
  }));

  renamed.sort((left, right) => compareCodeUnits(relationalClauseKey(left), relationalClauseKey(right)));
  return {
    clauses: renamed,
    literalCount: renamed.length,
    variableCount: collectClauseVariables(renamed).length,
    canonicalKey: serializeCanonicalJson(renamed)
  };
}

/** Checks whether `pattern` matches `concrete` consistently under `binding`. */
export function relationalTermsMatch(
  pattern: FactTerm,
  concrete: FactTerm,
  binding: Map<string, FactTerm>
): boolean {
  if (pattern.kind === "variable") {
    const existing = binding.get(pattern.name);
    if (existing === undefined) {
      binding.set(pattern.name, concrete);
      return true;
    }
    return serializeCanonicalJson(existing) === serializeCanonicalJson(concrete);
  }
  return serializeCanonicalJson(pattern) === serializeCanonicalJson(concrete);
}

/** Checks whether `general` theta-subsumes `specific` while preserving `$target` identity. */
export function relationalClausesSubsume(
  general: readonly ConditionClause[],
  specific: readonly ConditionClause[]
): boolean {
  if (general.length > specific.length) return false;
  const initialBinding = new Map<string, FactTerm>([["$target", TARGET_VAR_TERM]]);

  function matchClause(idx: number, binding: Map<string, FactTerm>): boolean {
    if (idx >= general.length) return true;
    const gClause = general[idx]!;
    const gTruth = gClause.expectedTruth ?? "true";

    for (const sClause of specific) {
      if (sClause.atom.predicate !== gClause.atom.predicate) continue;
      if ((sClause.expectedTruth ?? "true") !== gTruth) continue;
      if (sClause.atom.args.length !== gClause.atom.args.length) continue;

      const nextBinding = new Map(binding);
      let ok = true;
      for (let i = 0; i < gClause.atom.args.length; i += 1) {
        if (!relationalTermsMatch(gClause.atom.args[i]!, sClause.atom.args[i]!, nextBinding)) {
          ok = false;
          break;
        }
      }
      if (ok && matchClause(idx + 1, nextBinding)) return true;
    }
    return false;
  }

  return matchClause(0, initialBinding);
}

function extractConnectedSubgraphs(
  clauses: readonly ConditionClause[],
  maxSize: number
): readonly RelationalHypothesisTemplate[] {
  const results = new Map<string, RelationalHypothesisTemplate>();
  const upper = Math.min(maxSize, clauses.length);
  for (let size = 2; size <= upper; size += 1) {
    const pick = (startIdx: number, chosen: ConditionClause[]): void => {
      if (chosen.length === size) {
        if (!isClauseSetConnected(chosen, false)) return;
        const canonical = canonicalizeRelationalClauses(chosen, false);
        if (!results.has(canonical.canonicalKey)) results.set(canonical.canonicalKey, canonical);
        return;
      }
      const remaining = size - chosen.length;
      for (let i = startIdx; i <= clauses.length - remaining; i += 1) {
        chosen.push(clauses[i]!);
        pick(i + 1, chosen);
        chosen.pop();
      }
    };
    pick(0, []);
  }
  return [...results.values()];
}

/**
 * Extracts reusable derived `FactRule` predicate abstractions ONLY when Minimum Description Length
 * strictly drops (`bitsSaved > ruleCost`) across `>= minContexts` (default `2`) distinct contexts.
 */
export function extractMdlPredicateAbstractions(
  rules: readonly ConnectionRule[],
  options: MdlAbstractionOptions = {}
): MdlAbstractionResult {
  const minContexts = Math.max(2, Math.floor(options.minContexts ?? DEFAULT_MIN_CONTEXTS));
  const literalBits = options.literalBits ?? DEFAULT_LITERAL_BITS;
  const headerBits = options.ruleHeaderBits ?? DEFAULT_RULE_HEADER_BITS;
  const idPrefix = options.idPrefix ?? "l2_5.mdl";
  const completePredicates = new Set<string>(options.completePredicates ?? []);
  const maxSubgraphSize = 4;

  const occurrences = new Map<
    string,
    {
      readonly template: RelationalHypothesisTemplate;
      readonly ruleIds: Set<string>;
      readonly contextKeys: Set<string>;
    }
  >();

  let maxInputStratum = 0;
  for (const rule of rules) {
    if (rule.kind === "fact" && rule.stratum > maxInputStratum) maxInputStratum = rule.stratum;
    const safeClauses = rule.when.filter(
      (clause) =>
        clause.expectedTruth !== "unknown" || completePredicates.has(clause.atom.predicate)
    );
    const subgraphs = extractConnectedSubgraphs(safeClauses, maxSubgraphSize);
    const ctxKey = options.contextByRuleId?.get(rule.id) ?? rule.id;
    for (const subgraph of subgraphs) {
      const existing = occurrences.get(subgraph.canonicalKey);
      if (existing !== undefined) {
        existing.ruleIds.add(rule.id);
        existing.contextKeys.add(ctxKey);
      } else {
        occurrences.set(subgraph.canonicalKey, {
          template: subgraph,
          ruleIds: new Set([rule.id]),
          contextKeys: new Set([ctxKey])
        });
      }
    }
  }

  let patternsEvaluated = 0;
  let rejectedForMdl = 0;

  type CandidateRecord = {
    readonly template: RelationalHypothesisTemplate;
    readonly matchedRuleIds: readonly string[];
    readonly distinctContextCount: number;
    readonly bitsSaved: number;
    readonly ruleCost: number;
    readonly netBitsSaved: number;
  };

  const passing: CandidateRecord[] = [];
  for (const entry of occurrences.values()) {
    if (entry.contextKeys.size < minContexts) continue;
    patternsEvaluated += 1;
    const matchCount = entry.ruleIds.size;
    const clauseCount = entry.template.literalCount;
    const bitsSaved = matchCount * (clauseCount - 1) * literalBits;
    const ruleCost = headerBits + clauseCount * literalBits;
    if (bitsSaved <= ruleCost) {
      rejectedForMdl += 1;
      continue;
    }
    passing.push({
      template: entry.template,
      matchedRuleIds: [...entry.ruleIds].sort(compareCodeUnits),
      distinctContextCount: entry.contextKeys.size,
      bitsSaved,
      ruleCost,
      netBitsSaved: bitsSaved - ruleCost
    });
  }

  passing.sort((left, right) => {
    if (left.netBitsSaved !== right.netBitsSaved) return right.netBitsSaved - left.netBitsSaved;
    if (left.template.literalCount !== right.template.literalCount) {
      return right.template.literalCount - left.template.literalCount;
    }
    return compareCodeUnits(left.template.canonicalKey, right.template.canonicalKey);
  });

  const accepted: CandidateRecord[] = [];
  for (const candidate of passing) {
    const subsumed = accepted.some(
      (bigger) =>
        candidate.matchedRuleIds.every((id) => bigger.matchedRuleIds.includes(id)) &&
        relationalClausesSubsume(candidate.template.clauses, bigger.template.clauses)
    );
    if (!subsumed) accepted.push(candidate);
  }

  const abstractions: MdlPredicateAbstraction[] = accepted.map((record) => {
    const digest = environmentNodeKeyDigest([record.template.canonicalKey]).slice(0, 8);
    const derivedPredicate = `mdl_pattern_${digest}`;
    const headVars = collectClauseVariables(record.template.clauses).map(
      (name): FactTerm => ({ kind: "variable", name })
    );
    const factRule = factRuleSchema.parse({
      kind: "fact",
      id: `${idPrefix}.${digest}`,
      name: `MDL predicate abstraction ${digest}`,
      description: `Derived from ${String(record.matchedRuleIds.length)} rules across ${String(record.distinctContextCount)} distinct contexts (net ${String(record.netBitsSaved)} bits saved).`,
      stratum: maxInputStratum + 1,
      layer: options.layer ?? "l2_5_workspace",
      evidenceGrade: "hypothesis",
      provenance: {
        supportCount: record.matchedRuleIds.length,
        distinctContextCount: record.distinctContextCount,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: record.template.literalCount,
        recencyMs: options.nowMs ?? 0,
        linguisticMatchStrength: 0,
        supportIds: [...record.matchedRuleIds],
        logicalCounterexampleIds: [],
        source: "learning.mdl_abstraction",
        updatedAtMs: options.nowMs ?? 0
      },
      when: [...record.template.clauses],
      assert: {
        predicate: derivedPredicate,
        args: headVars.length > 0 ? headVars : [{ kind: "literal", value: digest }]
      },
      assertTruth: "true",
      enabled: true
    });

    return {
      rule: factRule,
      patternKey: record.template.canonicalKey,
      matchedRuleIds: record.matchedRuleIds,
      distinctContextCount: record.distinctContextCount,
      bitsSaved: record.bitsSaved,
      ruleCost: record.ruleCost,
      netBitsSaved: record.netBitsSaved
    };
  });

  return { abstractions, patternsEvaluated, rejectedForMdl };
}
