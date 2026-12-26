import { k3And, k3OrAll } from "@fluxiq/contracts/connections";
import type { ActionSafetyLevel, ConditionClause, FactAtom, FactTerm, GoalSpec, KnowledgeFact, TransitionExpectation, TransitionRule, TruthValue } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import {
  createFactIndex, evaluateConditionClauses, factTermsEqual, fastAtomKey,
  fastTermKey, isBuiltinPredicate, sortBindings, substituteAtom, substituteTerm
} from "../../inference/index.ts";
import type { Bindings, DerivedFact, FactIndex, UnificationContext } from "../../inference/index.ts";
import { compareCodeUnits } from "../../knowledge-base/index.ts";
import { rankSafeProbesByInfoGain } from "../../knowledge-gap/index.ts";
import type { InfoGainProbeInputEntry } from "../../knowledge-gap/index.ts";
import type { WorkingMemoryState } from "../../working-memory/index.ts";
import { buildActionKey, resolveEffectiveSafety } from "../action-spec.ts";
import { computeBetaBernoulliReliability, scoreCandidateRule } from "../scoring.ts";
import {
  LOOKAHEAD_DEFAULT_MAX_DEPTH, LOOKAHEAD_FAST_PATH_MIN_RELIABILITY,
  LOOKAHEAD_HARD_MAX_BRANCHING_FACTOR, LOOKAHEAD_HARD_MAX_DEPTH,
  LOOKAHEAD_HARD_MAX_EXPANSIONS, LOOKAHEAD_HARD_MAX_TIME_BUDGET_MS,
  LOOKAHEAD_SCORING_WEIGHTS
} from "./types.ts";
import type { CandidateLookaheadSummary, LookaheadBudget, LookaheadCandidateAction, LookaheadStep, SymbolicLookaheadInput, SymbolicLookaheadResult } from "./types.ts";

const SCORE_PRECISION = 10_000;
const SAFETY_ORDER: Readonly<Record<ActionSafetyLevel, number>> = { read_only: 0, reversible: 1, lasting: 2 };
const EMPTY_BINDINGS: Bindings = Object.freeze({});
const EMPTY_INPUTS: Readonly<Record<string, JsonValue>> = Object.freeze({});
const EMPTY_DERIVED: readonly DerivedFact[] = Object.freeze([]);
const EMPTY_DERIVED_MAP: ReadonlyMap<string, readonly DerivedFact[]> = new Map();
const EMPTY_ATOM_MAP: ReadonlyMap<string, readonly FactAtom[]> = new Map();
const EMPTY_TRUTH_MAP: ReadonlyMap<string, TruthValue> = new Map();
const EMPTY_ATTR_MAP: ReadonlyMap<string, FactTerm | undefined> = new Map();
const EMPTY_CTX_MAP: ReadonlyMap<string, string | undefined> = new Map();
const EMPTY_STR_SET: ReadonlySet<string> = new Set();
const EMPTY_ACT_MAP: ReadonlyMap<string, ReadonlySet<string>> = new Map();

type Budget = { maxDepth: number; maxExpansions: number; branchingFactor: number; timeBudgetMs: number; discountGamma: number };
type GoalForm = { branches: readonly (readonly ConditionClause[])[]; goalPredicates: ReadonlySet<string>; totalAtomCount: number };
type GoalEval = { truth: TruthValue; remainingAtoms: number; totalAtoms: number; progressFraction: number };
type PrepRoot = { candidate: LookaheadCandidateAction; effectiveSafety: ActionSafetyLevel; authorized: boolean; reliability: number };
type PrepRule = { rule: TransitionRule; safety: ActionSafetyLevel; reliability: number; baseScore: number; alignsGoal: boolean };
type OverlayState = {
  baseFactIndex: FactIndex; overlayFactIndex: FactIndex; extraFacts: readonly KnowledgeFact[];
  derivedByPredicate: ReadonlyMap<string, readonly DerivedFact[]>; inputBindings: Readonly<Record<string, JsonValue>>;
  isAtomComplete?: (atom: FactAtom) => boolean;
  factOverrides: ReadonlyMap<string, TruthValue>; factOverrideAtoms: ReadonlyMap<string, FactAtom>;
  positiveOverridesByPredicate: ReadonlyMap<string, readonly FactAtom[]>;
  attrOverrides: ReadonlyMap<string, FactTerm | undefined>; contextOverrides: ReadonlyMap<string, string | undefined>;
  removedNodeIds: ReadonlySet<string>; addedNodeIds: ReadonlySet<string>; addedNodeActions: ReadonlyMap<string, ReadonlySet<string>>;
  hasOverrides: boolean; projectionSeq: number; stateFingerprint: string;
};
type Draft = {
  parent: OverlayState; rule: TransitionRule; projectionSeq: number; bindings: Record<string, FactTerm>;
  factOverrides?: Map<string, TruthValue>; factOverrideAtoms?: Map<string, FactAtom>;
  attrOverrides?: Map<string, FactTerm | undefined>; contextOverrides?: Map<string, string | undefined>;
  removedNodeIds?: Set<string>; addedNodeIds?: Set<string>; addedNodeActions?: Map<string, ReadonlySet<string>>;
  newPositiveFacts?: KnowledgeFact[]; positiveFactChanged: boolean;
};
type TrajEval = {
  rootIndex: number; trajectory: readonly LookaheadStep[]; goalEval: GoalEval; cumulativeReliability: number;
  worstSafety: ActionSafetyLevel; containsLasting: boolean; safetyMargin: number; totalScore: number;
};
type SearchNode = {
  rootIndex: number; depth: number; state: OverlayState; trajectory: readonly LookaheadStep[];
  visitedActionKeys: ReadonlySet<string>; cumulativeReliability: number; worstSafety: ActionSafetyLevel;
  containsLasting: boolean; eval: TrajEval; ruleOrderTie: string; actionOrderTie: string;
};

const roundScore = (v: number): number => {
  const r = Math.round(v * SCORE_PRECISION) / SCORE_PRECISION;
  return Object.is(r, -0) ? 0 : r;
};
const maxSafety = (l: ActionSafetyLevel, r: ActionSafetyLevel): ActionSafetyLevel => (SAFETY_ORDER[r] > SAFETY_ORDER[l] ? r : l);
const attrKeyOf = (nodeId: string, attr: string): string => `${nodeId.length}:${nodeId}:${attr}`;
const isGround = (atom: FactAtom): boolean => atom.args.every((a) => a.kind !== "variable");
const isClauseObj = (e: FactAtom | ConditionClause): e is ConditionClause => "atom" in e && typeof e.atom === "object" && e.atom !== null;
const elapsed = (clock: () => number, startMs: number): number => Math.max(0, roundScore(clock() - startMs));
const fastActionKey = (action: string, targetNodeId: string | undefined, params: Readonly<Record<string, JsonValue>>): string =>
  params === EMPTY_INPUTS ? `${action}::${targetNodeId ?? ""}::{}` : buildActionKey(action, targetNodeId, params);

function normalizeBudget(b: LookaheadBudget | undefined): Budget {
  const gamma = b?.discountGamma ?? LOOKAHEAD_SCORING_WEIGHTS.discountGamma;
  return {
    maxDepth: Math.max(1, Math.min(LOOKAHEAD_HARD_MAX_DEPTH, Math.floor(b?.maxDepth ?? LOOKAHEAD_DEFAULT_MAX_DEPTH))),
    maxExpansions: Math.max(1, Math.min(LOOKAHEAD_HARD_MAX_EXPANSIONS, Math.floor(b?.maxExpansions ?? LOOKAHEAD_HARD_MAX_EXPANSIONS))),
    branchingFactor: Math.max(1, Math.min(LOOKAHEAD_HARD_MAX_BRANCHING_FACTOR, Math.floor(b?.branchingFactor ?? LOOKAHEAD_HARD_MAX_BRANCHING_FACTOR))),
    timeBudgetMs: Math.max(0.1, Math.min(LOOKAHEAD_HARD_MAX_TIME_BUDGET_MS, b?.timeBudgetMs ?? LOOKAHEAD_HARD_MAX_TIME_BUDGET_MS)),
    discountGamma: gamma > 0 && gamma <= 1 ? gamma : LOOKAHEAD_SCORING_WEIGHTS.discountGamma
  };
}

function collectGoalBranches(spec: GoalSpec, inherited: readonly ConditionClause[]): (readonly ConditionClause[])[] {
  const verify = [...inherited, ...(spec.verify ?? [])];
  if (spec.kind === "achieve_facts") return [[...spec.facts, ...verify]];
  if (spec.kind === "extract_data" || spec.kind === "for_each") {
    const pattern = spec.kind === "extract_data" ? spec.fromPattern : spec.source.fromPattern;
    const out = pattern !== undefined ? [{ atom: pattern, expectedTruth: "true" as const }, ...verify] : verify;
    return out.length > 0 ? [out] : [];
  }
  if (spec.kind === "sequence") {
    const combined: ConditionClause[] = [];
    for (const step of spec.steps) {
      const first = collectGoalBranches(step, [])[0];
      if (first !== undefined) combined.push(...first);
    }
    combined.push(...verify);
    return combined.length > 0 ? [combined] : [];
  }
  return spec.alternatives.flatMap((alt) => collectGoalBranches(alt, verify)).filter((br) => br.length > 0);
}

function compileGoalForm(goal: GoalSpec | undefined, goalAtoms: readonly (FactAtom | ConditionClause)[] | undefined): GoalForm {
  const branches = goalAtoms !== undefined && goalAtoms.length > 0
    ? [goalAtoms.map((e) => (isClauseObj(e) ? e : { atom: e, expectedTruth: "true" as const }))]
    : goal !== undefined ? collectGoalBranches(goal, []) : [];
  const goalPredicates = new Set<string>();
  let minAtoms: number | undefined;
  for (const br of branches) {
    if (minAtoms === undefined || br.length < minAtoms) minAtoms = br.length;
    for (const c of br) goalPredicates.add(c.atom.predicate);
  }
  return { branches, goalPredicates, totalAtomCount: minAtoms ?? 0 };
}

function overlayCtx(state: OverlayState): UnificationContext {
  const idx = state.overlayFactIndex;
  return {
    kb: idx.kb, workingMemory: idx.workingMemory, derivedFacts: EMPTY_DERIVED,
    derivedFactsByPredicate: state.derivedByPredicate, extraFacts: state.extraFacts,
    inputBindings: state.inputBindings, factIndex: idx,
    ...(state.isAtomComplete !== undefined ? { isAtomComplete: state.isAtomComplete } : {})
  };
}

function createRootState(input: SymbolicLookaheadInput): OverlayState {
  return {
    baseFactIndex: input.factIndex, overlayFactIndex: input.factIndex, extraFacts: input.factIndex.extraFactsRef,
    derivedByPredicate: input.derivedFactsByPredicate ?? EMPTY_DERIVED_MAP,
    inputBindings: input.inputBindings ?? EMPTY_INPUTS,
    ...(input.isAtomComplete !== undefined ? { isAtomComplete: input.isAtomComplete } : {}),
    factOverrides: EMPTY_TRUTH_MAP, factOverrideAtoms: EMPTY_ATOM_MAP as unknown as ReadonlyMap<string, FactAtom>,
    positiveOverridesByPredicate: EMPTY_ATOM_MAP, attrOverrides: EMPTY_ATTR_MAP, contextOverrides: EMPTY_CTX_MAP,
    removedNodeIds: EMPTY_STR_SET, addedNodeIds: EMPTY_STR_SET, addedNodeActions: EMPTY_ACT_MAP,
    hasOverrides: false, projectionSeq: 0, stateFingerprint: ""
  };
}

function compareTruth(actual: TruthValue, expected: TruthValue): TruthValue {
  if (expected === "unknown") return actual === "unknown" ? "true" : "false";
  return actual === expected ? "true" : actual === "unknown" ? "unknown" : "false";
}

function resolveOverrideTruth(atom: FactAtom, state: OverlayState): TruthValue | undefined {
  const { predicate, args } = atom;
  if (predicate === "context_matches" && args.length === 2 && args[0]?.kind === "literal" && typeof args[0].value === "string" && state.contextOverrides.has(args[0].value)) {
    const ov = state.contextOverrides.get(args[0].value);
    if (ov === undefined) return "unknown";
    return args[1]?.kind === "literal" ? (String(args[1].value) === ov ? "true" : "false") : undefined;
  }
  const target = args[0];
  if (target?.kind === "nodeId") {
    if (predicate === "node_present" && args.length === 1) {
      if (state.removedNodeIds.has(target.nodeId)) return "false";
      if (state.addedNodeIds.has(target.nodeId)) return "true";
    } else if (predicate === "offers_action" && args.length === 2) {
      if (state.removedNodeIds.has(target.nodeId)) return "false";
      if (args[1]?.kind === "literal" && typeof args[1].value === "string" && state.addedNodeActions.get(target.nodeId)?.has(args[1].value) === true) return "true";
    } else if (predicate === "node_attr" && args.length === 3) {
      if (state.removedNodeIds.has(target.nodeId)) return "false";
      if (args[1]?.kind === "literal" && typeof args[1].value === "string" && args[2] !== undefined) {
        const ak = attrKeyOf(target.nodeId, args[1].value);
        if (state.attrOverrides.has(ak)) {
          const ov = state.attrOverrides.get(ak);
          return ov === undefined ? "unknown" : factTermsEqual(ov, args[2]) ? "true" : "false";
        }
      }
    }
  }
  return state.factOverrides.size > 0 ? state.factOverrides.get(fastAtomKey(atom)) : undefined;
}

function tryBindAtom(pattern: FactAtom, candidate: FactAtom, initial: Bindings): Bindings | undefined {
  if (pattern.predicate !== candidate.predicate || pattern.args.length !== candidate.args.length) return undefined;
  const next: Record<string, FactTerm> = { ...initial };
  let mutated = false;
  for (let i = 0; i < pattern.args.length; i += 1) {
    const [p, c] = [pattern.args[i], candidate.args[i]];
    if (p === undefined || c === undefined) return undefined;
    if (p.kind === "variable") {
      if (next[p.name] !== undefined) {
        if (!factTermsEqual(next[p.name]!, c)) return undefined;
      } else {
        next[p.name] = c;
        mutated = true;
      }
    } else if (!factTermsEqual(p, c)) return undefined;
  }
  return mutated ? sortBindings(next) : initial;
}

function verifyMatch(clauses: readonly ConditionClause[], bindings: Bindings, state: OverlayState): boolean {
  for (const c of clauses) {
    const sub = substituteAtom(c.atom, bindings);
    if (!isGround(sub)) continue;
    const ov = resolveOverrideTruth(sub, state);
    if (ov !== undefined && compareTruth(ov, c.expectedTruth ?? "true") !== "true") return false;
  }
  return true;
}

function evalSingleGroundFast(clause: ConditionClause, state: OverlayState): TruthValue | undefined {
  if (!isGround(clause.atom)) return undefined;
  const exp = clause.expectedTruth ?? "true";
  const ov = state.hasOverrides ? resolveOverrideTruth(clause.atom, state) : undefined;
  if (ov !== undefined) return compareTruth(ov, exp);
  if (!isBuiltinPredicate(clause.atom.predicate) && !state.overlayFactIndex.hasAnyAssertions(clause.atom.predicate)) {
    return exp === "unknown" ? ((state.isAtomComplete?.(clause.atom) ?? true) ? "true" : "unknown") : "unknown";
  }
  return undefined;
}

function evalClauses(clauses: readonly ConditionClause[], state: OverlayState, initial: Bindings = EMPTY_BINDINGS): { truth: TruthValue; matches: readonly Bindings[] } {
  if (clauses.length === 0) return { truth: "true", matches: [initial] };
  if (clauses.length === 1 && initial === EMPTY_BINDINGS) {
    const fastTruth = evalSingleGroundFast(clauses[0]!, state);
    if (fastTruth !== undefined) return { truth: fastTruth, matches: fastTruth === "true" ? [EMPTY_BINDINGS] : [] };
  }
  if (!state.hasOverrides) {
    const raw = evaluateConditionClauses(clauses, overlayCtx(state), initial);
    return { truth: raw.truth, matches: raw.matches.map((m) => m.bindings) };
  }
  let seeded: Record<string, FactTerm> = { ...initial };
  const remaining: ConditionClause[] = [];
  let accTruth: TruthValue = "true";
  for (const c of clauses) {
    const sub = substituteAtom(c.atom, seeded);
    const exp = c.expectedTruth ?? "true";
    if (sub.predicate === "context_matches" && sub.args.length === 2 && sub.args[0]?.kind === "literal" && typeof sub.args[0].value === "string" && state.contextOverrides.has(sub.args[0].value)) {
      const ov = state.contextOverrides.get(sub.args[0].value);
      const vArg = sub.args[1];
      if (ov === undefined) {
        accTruth = k3And(accTruth, exp === "unknown" ? "true" : "unknown");
        if (exp !== "unknown") return { truth: accTruth, matches: [] };
        continue;
      }
      if (vArg?.kind === "variable" && exp === "true") {
        seeded = { ...seeded, [vArg.name]: { kind: "literal", value: ov } };
        continue;
      }
      if (vArg?.kind === "literal") {
        const res = compareTruth(String(vArg.value) === ov ? "true" : "false", exp);
        accTruth = k3And(accTruth, res);
        if (res !== "true") return { truth: res, matches: [] };
        continue;
      }
    }
    if (isGround(sub)) {
      const ov = resolveOverrideTruth(sub, state);
      if (ov !== undefined) {
        const res = compareTruth(ov, exp);
        accTruth = k3And(accTruth, res);
        if (res !== "true") return { truth: res, matches: [] };
        continue;
      }
    }
    remaining.push(c);
  }
  const seedBindings = sortBindings(seeded);
  if (remaining.length === 0) return { truth: accTruth, matches: [seedBindings] };
  const raw = evaluateConditionClauses(remaining, overlayCtx(state), seedBindings);
  const valid: Bindings[] = [];
  const seenKeys = new Set<string>();
  const addUnique = (b: Bindings): void => {
    let k = "";
    for (const n of Object.keys(b).sort(compareCodeUnits)) {
      if (b[n] !== undefined) k += `${n}=${fastTermKey(b[n]!) ?? ""}|`;
    }
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      valid.push(b);
    }
  };
  for (const m of raw.matches) {
    if (verifyMatch(remaining, m.bindings, state)) addUnique(m.bindings);
  }
  if (remaining.length === 1 && state.positiveOverridesByPredicate.size > 0 && (remaining[0]!.expectedTruth ?? "true") === "true") {
    const extras = state.positiveOverridesByPredicate.get(remaining[0]!.atom.predicate);
    if (extras !== undefined) {
      const sub = substituteAtom(remaining[0]!.atom, seedBindings);
      for (const a of extras) {
        const bound = tryBindAtom(sub, a, seedBindings);
        if (bound !== undefined && verifyMatch(remaining, bound, state)) addUnique(bound);
      }
    }
  }
  return valid.length > 0 ? { truth: k3And(accTruth, "true"), matches: valid } : { truth: k3And(accTruth, raw.truth === "true" ? "unknown" : raw.truth), matches: [] };
}

function evalGoal(form: GoalForm, state: OverlayState): GoalEval {
  if (form.branches.length === 0) return { truth: "unknown", remainingAtoms: 0, totalAtoms: 0, progressFraction: 0 };
  const truths: TruthValue[] = [];
  let bestRem = Number.POSITIVE_INFINITY;
  let bestTot = 0;
  let bestProg = -1;
  for (const br of form.branches) {
    if (br.length === 0) continue;
    let sat = 0;
    let ref = false;
    for (const c of br) {
      const t = evalClauses([c], state).truth;
      if (t === "true") sat += 1;
      else if (t === "false") ref = true;
    }
    truths.push(ref ? "false" : sat === br.length ? "true" : "unknown");
    const prog = sat / br.length;
    if (!ref && (prog > bestProg || (prog === bestProg && br.length - sat < bestRem))) {
      bestProg = prog;
      bestRem = br.length - sat;
      bestTot = br.length;
    }
  }
  const overall = k3OrAll(truths);
  if (overall === "true") return { truth: "true", remainingAtoms: 0, totalAtoms: bestTot > 0 ? bestTot : form.totalAtomCount, progressFraction: 1 };
  if (overall === "false") return { truth: "false", remainingAtoms: form.totalAtomCount, totalAtoms: form.totalAtomCount, progressFraction: 0 };
  return { truth: "unknown", remainingAtoms: Number.isFinite(bestRem) ? bestRem : form.totalAtomCount, totalAtoms: bestTot > 0 ? bestTot : form.totalAtomCount, progressFraction: bestProg > 0 ? bestProg : 0 };
}

function recordFact(d: Draft, atom: FactAtom, truth: TruthValue): void {
  const key = fastAtomKey(atom);
  (d.factOverrides ??= new Map(d.parent.factOverrides)).set(key, truth);
  (d.factOverrideAtoms ??= new Map(d.parent.factOverrideAtoms)).set(key, atom);
  const first = atom.args[0];
  if (atom.predicate === "node_present" && atom.args.length === 1 && first?.kind === "nodeId") {
    if (truth === "true") {
      if (d.parent.removedNodeIds.has(first.nodeId) || d.removedNodeIds?.has(first.nodeId)) (d.removedNodeIds ??= new Set(d.parent.removedNodeIds)).delete(first.nodeId);
      (d.addedNodeIds ??= new Set(d.parent.addedNodeIds)).add(first.nodeId);
    } else if (truth === "false") {
      (d.removedNodeIds ??= new Set(d.parent.removedNodeIds)).add(first.nodeId);
      if (d.parent.addedNodeIds.has(first.nodeId) || d.addedNodeIds?.has(first.nodeId)) (d.addedNodeIds ??= new Set(d.parent.addedNodeIds)).delete(first.nodeId);
      if (d.parent.addedNodeActions.has(first.nodeId) || d.addedNodeActions?.has(first.nodeId)) (d.addedNodeActions ??= new Map(d.parent.addedNodeActions)).delete(first.nodeId);
    }
  } else if (atom.predicate === "offers_action" && atom.args.length === 2 && first?.kind === "nodeId" && atom.args[1]?.kind === "literal" && typeof atom.args[1].value === "string" && truth === "true") {
    const map = (d.addedNodeActions ??= new Map(d.parent.addedNodeActions));
    const cur = map.get(first.nodeId);
    if (cur === undefined) map.set(first.nodeId, new Set([atom.args[1].value]));
    else if (!cur.has(atom.args[1].value)) map.set(first.nodeId, new Set([...cur, atom.args[1].value]));
  } else if (atom.predicate === "node_attr" && atom.args.length === 3 && first?.kind === "nodeId" && atom.args[1]?.kind === "literal" && typeof atom.args[1].value === "string" && atom.args[2] !== undefined && truth === "true") {
    (d.attrOverrides ??= new Map(d.parent.attrOverrides)).set(attrKeyOf(first.nodeId, atom.args[1].value), atom.args[2]);
  }
  if (truth === "true") {
    d.positiveFactChanged = true;
    (d.newPositiveFacts ??= []).push({ id: `proj:${String(d.projectionSeq)}:${d.rule.id}:${key}`, predicate: atom.predicate, args: [...atom.args], truth: "true", layer: d.rule.layer, evidenceGrade: d.rule.evidenceGrade, source: "lookahead.projection" });
  }
}

function applyExpectation(d: Draft, exp: TransitionExpectation): boolean {
  if (exp.kind === "fact") {
    const a = substituteAtom(exp.atom, d.bindings);
    if (!isGround(a)) return false;
    recordFact(d, a, exp.truth ?? "true");
    return true;
  }
  if (exp.kind === "attr_changed") {
    const t = substituteTerm(exp.target, d.bindings);
    if (t.kind !== "nodeId") return false;
    const v = exp.expectedValue !== undefined ? substituteTerm(exp.expectedValue, d.bindings) : undefined;
    if (v === undefined || v.kind === "variable") (d.attrOverrides ??= new Map(d.parent.attrOverrides)).set(attrKeyOf(t.nodeId, exp.attribute), undefined);
    else recordFact(d, { predicate: "node_attr", args: [t, { kind: "literal", value: exp.attribute }, v] }, "true");
    return true;
  }
  if (exp.kind === "node_added") {
    const ex = exp.nodeVar !== undefined ? d.bindings[exp.nodeVar] : undefined;
    const nodeId = ex?.kind === "nodeId" ? ex.nodeId : `proj_node_${d.rule.id}_${exp.nodeVar ?? String(d.projectionSeq)}`;
    if (exp.nodeVar !== undefined) d.bindings[exp.nodeVar] = { kind: "nodeId", nodeId };
    recordFact(d, { predicate: "node_present", args: [{ kind: "nodeId", nodeId }] }, "true");
    if (exp.nodePattern !== undefined) {
      const pat = substituteAtom(exp.nodePattern, d.bindings);
      if (isGround(pat)) recordFact(d, pat, "true");
    }
    return true;
  }
  if (exp.kind === "node_removed") {
    const t = substituteTerm(exp.target, d.bindings);
    if (t.kind !== "nodeId") return false;
    recordFact(d, { predicate: "node_present", args: [t] }, "false");
    return true;
  }
  if (exp.kind === "context_changed") {
    const v = exp.expectedValue !== undefined ? substituteTerm(exp.expectedValue, d.bindings) : undefined;
    (d.contextOverrides ??= new Map(d.parent.contextOverrides)).set(exp.field, v?.kind === "literal" ? String(v.value) : undefined);
    return true;
  }
  return false;
}

function projectOntoOverlay(
  parent: OverlayState, candidate: LookaheadCandidateAction, seenSet?: Set<string>, nextDepth?: number
): { state: OverlayState; appliedCount: number } | undefined {
  if (candidate.rule.expect.length === 0) return { state: parent, appliedCount: 0 };
  const d: Draft = { parent, rule: candidate.rule, projectionSeq: parent.projectionSeq + 1, bindings: { ...candidate.bindings }, positiveFactChanged: false };
  let appliedCount = 0;
  for (const exp of candidate.rule.expect) {
    if (applyExpectation(d, exp)) appliedCount += 1;
  }
  if (appliedCount === 0) return { state: parent, appliedCount: 0 };
  const factOverrides = d.factOverrides ?? parent.factOverrides;
  const factOverrideAtoms = d.factOverrideAtoms ?? parent.factOverrideAtoms;
  const attrOverrides = d.attrOverrides ?? parent.attrOverrides;
  const contextOverrides = d.contextOverrides ?? parent.contextOverrides;
  const removedNodeIds = d.removedNodeIds ?? parent.removedNodeIds;
  const addedNodeIds = d.addedNodeIds ?? parent.addedNodeIds;
  const addedNodeActions = d.addedNodeActions ?? parent.addedNodeActions;
  const fpParts: string[] = [];
  for (const [k, t] of factOverrides) fpParts.push(`f:${k}=${t}`);
  for (const [k, v] of attrOverrides) fpParts.push(`a:${k}=${v !== undefined ? fastTermKey(v) ?? "?" : "_"}`);
  for (const [k, v] of contextOverrides) fpParts.push(`c:${k}=${v ?? "_"}`);
  for (const id of removedNodeIds) fpParts.push(`r:${id}`);
  for (const id of addedNodeIds) fpParts.push(`n:${id}`);
  fpParts.sort(compareCodeUnits);
  const stateFingerprint = fpParts.join(";");
  if (seenSet !== undefined && nextDepth !== undefined && stateFingerprint.length > 0) {
    const fk = `${String(nextDepth)}:${stateFingerprint}`;
    if (seenSet.has(fk)) return undefined;
    seenSet.add(fk);
  }
  const hasNewPos = d.newPositiveFacts !== undefined && d.newPositiveFacts.length > 0;
  const extraFacts = hasNewPos ? [...parent.extraFacts, ...d.newPositiveFacts!] : parent.extraFacts;
  const overlayFactIndex = hasNewPos
    ? createFactIndex(parent.baseFactIndex.kb, parent.baseFactIndex.workingMemory, extraFacts, parent.derivedByPredicate.size > 0 ? parent.derivedByPredicate : undefined)
    : parent.overlayFactIndex;
  let positiveOverridesByPredicate = parent.positiveOverridesByPredicate;
  if (d.positiveFactChanged) {
    const out = new Map<string, FactAtom[]>();
    for (const [k, truth] of factOverrides) {
      const a = truth === "true" ? factOverrideAtoms.get(k) : undefined;
      if (a === undefined) continue;
      const list = out.get(a.predicate);
      if (list !== undefined) list.push(a);
      else out.set(a.predicate, [a]);
    }
    positiveOverridesByPredicate = out;
  }
  return {
    appliedCount,
    state: {
      baseFactIndex: parent.baseFactIndex, overlayFactIndex, extraFacts, derivedByPredicate: parent.derivedByPredicate,
      inputBindings: parent.inputBindings, ...(parent.isAtomComplete !== undefined ? { isAtomComplete: parent.isAtomComplete } : {}),
      factOverrides, factOverrideAtoms, positiveOverridesByPredicate, attrOverrides, contextOverrides,
      removedNodeIds, addedNodeIds, addedNodeActions, hasOverrides: true, projectionSeq: d.projectionSeq, stateFingerprint
    }
  };
}

const safetyMarginOf = (worst: ActionSafetyLevel, goalSatisfied: boolean): number =>
  worst === "read_only" ? LOOKAHEAD_SCORING_WEIGHTS.readOnlyMargin : worst === "reversible" ? LOOKAHEAD_SCORING_WEIGHTS.reversibleMargin : goalSatisfied ? LOOKAHEAD_SCORING_WEIGHTS.lastingGoalPenalty : LOOKAHEAD_SCORING_WEIGHTS.lastingNonGoalPenalty;
const baseBonusOf = (baseScore: number): number =>
  roundScore(Math.max(-LOOKAHEAD_SCORING_WEIGHTS.baseScoreCap, Math.min(LOOKAHEAD_SCORING_WEIGHTS.baseScoreCap, baseScore * LOOKAHEAD_SCORING_WEIGHTS.baseScoreScale)));

function scoreTrajectory(rootIndex: number, rootCandidate: PrepRoot, trajectory: readonly LookaheadStep[], goalEval: GoalEval, cumRel: number, worstSafety: ActionSafetyLevel, containsLasting: boolean, gamma: number): TrajEval {
  const discount = Math.pow(gamma, trajectory.length);
  const core = goalEval.truth === "true" ? discount * (LOOKAHEAD_SCORING_WEIGHTS.goalSatisfiedValue * cumRel) : goalEval.truth === "false" ? discount * LOOKAHEAD_SCORING_WEIGHTS.refutedPenalty : discount * (goalEval.progressFraction * LOOKAHEAD_SCORING_WEIGHTS.regressionWeight * cumRel);
  const safetyMargin = safetyMarginOf(worstSafety, goalEval.truth === "true");
  return { rootIndex, trajectory, goalEval, cumulativeReliability: roundScore(cumRel), worstSafety, containsLasting, safetyMargin, totalScore: roundScore(core + safetyMargin + baseBonusOf(rootCandidate.candidate.baseScore)) };
}

function compareRank(lTruth: TruthValue, lLasting: boolean, lScore: number, lRuleId: string, lKey: string, rTruth: TruthValue, rLasting: boolean, rScore: number, rRuleId: string, rKey: string): number {
  const lSafeGoal = lTruth === "true" && !lLasting;
  const rSafeGoal = rTruth === "true" && !rLasting;
  if (lSafeGoal !== rSafeGoal) return lSafeGoal ? -1 : 1;
  if (Math.abs(rScore - lScore) > LOOKAHEAD_SCORING_WEIGHTS.scoreEpsilon) return rScore - lScore;
  const rOrd = compareCodeUnits(lRuleId, rRuleId);
  return rOrd !== 0 ? rOrd : compareCodeUnits(lKey, rKey);
}

function resolveSafetyAuth(c: LookaheadCandidateAction, env: Environment | undefined, fi: FactIndex, allow: boolean, block: boolean): { effectiveSafety: ActionSafetyLevel; authorized: boolean } {
  const declared = c.safety !== undefined ? maxSafety(c.safety, c.rule.safety) : c.rule.safety;
  const effectiveSafety = resolveEffectiveSafety(declared, c.rule.do.action, env, fi.kb);
  return effectiveSafety !== "lasting" ? { effectiveSafety, authorized: true } : { effectiveSafety, authorized: !block && (allow || c.lastingAuthorized === true) };
}

function collectRulePool(input: SymbolicLookaheadInput, goalPreds: ReadonlySet<string>, allowLasting: boolean, blockLasting: boolean): readonly PrepRule[] {
  const seen = new Set<string>();
  const raw: TransitionRule[] = [];
  const push = (r: TransitionRule): void => {
    if (!seen.has(r.id) && r.enabled !== false && r.evidenceGrade !== "refuted" && r.evidenceGrade !== "needs_refinement") {
      seen.add(r.id);
      raw.push(r);
    }
  };
  if (input.transitionRules !== undefined) {
    for (const r of input.transitionRules) push(r);
  } else {
    for (const r of input.factIndex.kb.transitionRules) push(r);
    for (const c of input.candidates) push(c.rule);
  }
  const out: PrepRule[] = [];
  for (const rule of raw) {
    const safety = resolveEffectiveSafety(rule.safety, rule.do.action, input.environment, input.factIndex.kb);
    if (safety === "lasting" && (blockLasting || !allowLasting)) continue;
    const alignsGoal = rule.expect.some((e) =>
      (e.kind === "fact" && goalPreds.has(e.atom.predicate)) || (e.kind === "attr_changed" && goalPreds.has("node_attr")) ||
      ((e.kind === "node_added" || e.kind === "node_removed") && goalPreds.has("node_present")) ||
      (e.kind === "node_added" && e.nodePattern !== undefined && goalPreds.has(e.nodePattern.predicate)) ||
      (e.kind === "context_changed" && goalPreds.has("context_matches"))
    );
    out.push({ rule, safety, alignsGoal, reliability: computeBetaBernoulliReliability(rule.provenance.supportCount, rule.provenance.logicalCounterexampleCount).posterior, baseScore: scoreCandidateRule(rule).totalScore });
  }
  return out.sort((l, r) => l.alignsGoal !== r.alignsGoal ? (l.alignsGoal ? -1 : 1) : l.safety !== r.safety ? SAFETY_ORDER[l.safety] - SAFETY_ORDER[r.safety] : l.baseScore !== r.baseScore ? r.baseScore - l.baseScore : compareCodeUnits(l.rule.id, r.rule.id));
}

function expandSuccessors(state: OverlayState, visited: ReadonlySet<string>, pool: readonly PrepRule[], branching: number, allowLasting: boolean, blockLasting: boolean, wm: WorkingMemoryState): readonly { candidate: LookaheadCandidateAction; safety: ActionSafetyLevel; reliability: number }[] {
  const out: { candidate: LookaheadCandidateAction; safety: ActionSafetyLevel; reliability: number }[] = [];
  const seenKeys = new Set<string>();
  const hasWmNodes = wm.nodes.size > 0;
  for (const e of pool) {
    if (out.length >= branching) break;
    if (e.safety === "lasting" && (blockLasting || !allowLasting)) continue;
    const matchRes = evalClauses(e.rule.when, state);
    if (matchRes.truth !== "true" || matchRes.matches.length === 0) continue;
    for (const bindings of matchRes.matches) {
      if (out.length >= branching) break;
      let targetNodeId: string | undefined;
      if (e.rule.do.target !== undefined) {
        const resT = substituteTerm(e.rule.do.target, bindings);
        if (resT.kind !== "nodeId") continue;
        targetNodeId = resT.nodeId;
        const ak = attrKeyOf(targetNodeId, "disabled");
        const disTerm = state.attrOverrides.has(ak) ? state.attrOverrides.get(ak) : undefined;
        const disabled = state.attrOverrides.has(ak) ? (disTerm?.kind === "literal" && disTerm.value === true) : wm.nodes.get(targetNodeId)?.attributes.disabled === true;
        if (state.removedNodeIds.has(targetNodeId) || disabled) continue;
        if (state.addedNodeIds.has(targetNodeId)) {
          const addedActs = state.addedNodeActions.get(targetNodeId);
          if (addedActs !== undefined && !addedActs.has(e.rule.do.action)) continue;
        } else if (hasWmNodes) {
          const n = wm.nodes.get(targetNodeId);
          if (n === undefined || !n.actions.includes(e.rule.do.action)) continue;
        }
      }
      let frozen = EMPTY_INPUTS;
      let ok = true;
      if (e.rule.do.params !== undefined && Object.keys(e.rule.do.params).length > 0) {
        const params: Record<string, JsonValue> = {};
        for (const k of Object.keys(e.rule.do.params).sort(compareCodeUnits)) {
          const t = e.rule.do.params[k];
          if (t === undefined) continue;
          const s = substituteTerm(t, bindings);
          if (s.kind === "literal") params[k] = s.value;
          else if (s.kind === "nodeId") params[k] = s.nodeId;
          else if (Object.hasOwn(state.inputBindings, s.name) && state.inputBindings[s.name] !== undefined) params[k] = state.inputBindings[s.name]!;
          else {
            ok = false;
            break;
          }
        }
        frozen = Object.freeze(params);
      }
      if (!ok) continue;
      const actionKey = fastActionKey(e.rule.do.action, targetNodeId, frozen);
      if (visited.has(actionKey) || seenKeys.has(actionKey)) continue;
      seenKeys.add(actionKey);
      out.push({ safety: e.safety, reliability: e.reliability, candidate: { rule: e.rule, bindings, actionKey, baseScore: e.baseScore, ...(targetNodeId !== undefined ? { targetNodeId } : {}), safety: e.safety, params: frozen } });
    }
  }
  return out;
}

function makeStep(depth: number, c: LookaheadCandidateAction, safety: ActionSafetyLevel, stepRel: number, cumRel: number, ge: GoalEval, applied: number): LookaheadStep {
  return { depth, ruleId: c.rule.id, action: c.rule.do.action, actionKey: c.actionKey, ...(c.targetNodeId !== undefined ? { targetNodeId: c.targetNodeId } : {}), safety, stepReliability: stepRel, cumulativeReliability: roundScore(cumRel), goalTruth: ge.truth, remainingGoalAtoms: ge.remainingAtoms, totalGoalAtoms: ge.totalAtoms, appliedExpectationCount: applied };
}

function computeInfoGain(input: SymbolicLookaheadInput, bestByRoot: ReadonlyMap<number, TrajEval>, roots: readonly PrepRoot[]): ReadonlyMap<number, number> {
  const bonuses = new Map<number, number>();
  if (input.enableInfoGainBonus === false) return bonuses;
  const envEntries: InfoGainProbeInputEntry[] = [];
  const entryRoots: number[] = [];
  for (const [idx, ev] of bestByRoot) {
    const r = roots[idx];
    if (r === undefined || r.effectiveSafety === "lasting" || ev.goalEval.truth === "false") continue;
    if (r.candidate.expectedInfoGainBits !== undefined) bonuses.set(idx, roundScore(Math.max(0, r.candidate.expectedInfoGainBits) * LOOKAHEAD_SCORING_WEIGHTS.infoGainWeight));
    else if (input.environment !== undefined) {
      const c = r.candidate;
      envEntries.push({ candidate: { action: c.rule.do.action, ...(c.targetNodeId !== undefined ? { targetNodeId: c.targetNodeId } : {}), params: c.params ?? EMPTY_INPUTS, safety: r.effectiveSafety, actionKey: c.actionKey, probeKey: c.actionKey, rationale: `Lookahead exploration for rule ${c.rule.id}.` }, goalScore: c.baseScore, isReadOnly: r.effectiveSafety === "read_only" });
      entryRoots.push(idx);
    }
  }
  if (envEntries.length > 0 && input.environment !== undefined) {
    const ranked = rankSafeProbesByInfoGain({ environment: input.environment, workingMemory: input.factIndex.workingMemory, candidates: envEntries, knowledgeBase: input.factIndex.kb, ...(input.goal !== undefined ? { goal: input.goal } : {}) });
    const byKey = new Map(ranked.map((it) => [it.candidate.actionKey, it.eigPerCost]));
    for (const idx of entryRoots) {
      const eig = roots[idx] !== undefined ? byKey.get(roots[idx]!.candidate.actionKey) ?? 0 : 0;
      if (eig > 0) bonuses.set(idx, roundScore(eig * LOOKAHEAD_SCORING_WEIGHTS.infoGainWeight));
    }
  }
  return bonuses;
}

function makeSummary(root: PrepRoot, ev: TrajEval | undefined, infoGainBonus: number, totalAtoms: number, prunedByBranching: boolean): CandidateLookaheadSummary {
  const c = root.candidate;
  const tf = c.targetNodeId !== undefined ? { targetNodeId: c.targetNodeId } : {};
  if (!root.authorized || ev === undefined) {
    return {
      ruleId: c.rule.id, action: c.rule.do.action, actionKey: c.actionKey, ...tf, safety: root.effectiveSafety, baseScore: c.baseScore,
      lookaheadScore: Number.NEGATIVE_INFINITY, reliability: root.reliability, safetyMargin: 0, infoGainBonus: 0,
      remainingGoalAtoms: totalAtoms, totalGoalAtoms: totalAtoms, goalTruth: "unknown",
      containsLasting: !root.authorized || root.effectiveSafety === "lasting", projected: false, blockedBySafety: !root.authorized,
      prunedByBranching: root.authorized && prunedByBranching, bestTrajectory: [],
      reason: !root.authorized ? `Blocked unauthorized lasting action "${c.rule.do.action}" (fail-closed).` : prunedByBranching ? "Excluded by lookahead branching factor limit." : "Not expanded within lookahead budget."
    };
  }
  const pathText = ev.trajectory.map((s) => s.ruleId).join(" -> ");
  const reason = ev.goalEval.truth === "true" ? `Achieves goal in ${String(ev.trajectory.length)} step(s) via [${pathText}] (reliability=${String(ev.cumulativeReliability)}).` : ev.goalEval.truth === "false" ? `Refutes goal in ${String(ev.trajectory.length)} step(s) via [${pathText}].` : infoGainBonus > 0 ? `No direct goal path found; remaining=${String(ev.goalEval.remainingAtoms)}/${String(ev.goalEval.totalAtoms)}, infoGainBonus=${String(infoGainBonus)}.` : `Unresolved after depth ${String(ev.trajectory.length)}; remaining=${String(ev.goalEval.remainingAtoms)}/${String(ev.goalEval.totalAtoms)}.`;
  return {
    ruleId: c.rule.id, action: c.rule.do.action, actionKey: c.actionKey, ...tf, safety: root.effectiveSafety, baseScore: c.baseScore,
    lookaheadScore: roundScore(ev.totalScore + infoGainBonus), reliability: ev.cumulativeReliability, safetyMargin: ev.safetyMargin,
    infoGainBonus, remainingGoalAtoms: ev.goalEval.remainingAtoms, totalGoalAtoms: ev.goalEval.totalAtoms, goalTruth: ev.goalEval.truth,
    containsLasting: ev.containsLasting, projected: true, blockedBySafety: false, prunedByBranching: false, bestTrajectory: ev.trajectory, reason
  };
}

const compareSummaries = (l: CandidateLookaheadSummary, r: CandidateLookaheadSummary): number =>
  l.blockedBySafety !== r.blockedBySafety ? (l.blockedBySafety ? 1 : -1) : l.prunedByBranching !== r.prunedByBranching ? (l.prunedByBranching ? 1 : -1) : compareRank(l.goalTruth, l.containsLasting, l.lookaheadScore, l.ruleId, l.actionKey, r.goalTruth, r.containsLasting, r.lookaheadScore, r.ruleId, r.actionKey);
const compareFrontier = (l: SearchNode, r: SearchNode): number =>
  l.depth !== r.depth ? l.depth - r.depth : l.eval.totalScore !== r.eval.totalScore ? r.eval.totalScore - l.eval.totalScore : compareCodeUnits(l.ruleOrderTie, r.ruleOrderTie) || compareCodeUnits(l.actionOrderTie, r.actionOrderTie);

/** Performs bounded deterministic multi-step symbolic lookahead over a zero-copy `FactIndex` overlay without mutating the base `FactIndex`. */
export function planSymbolicLookahead(input: SymbolicLookaheadInput): SymbolicLookaheadResult {
  const clock = input.nowMs ?? (() => performance.now());
  const startMs = clock();
  const budget = normalizeBudget(input.budget);
  const allowLasting = input.allowLasting === true;
  const blockLasting = input.blockLasting === true;
  if (input.candidates.length === 0) {
    return { status: "no_candidates", bestTrajectory: [], bestTrajectoryGoalTruth: "unknown", bestTrajectoryReliability: 0, bestTrajectoryScore: 0, depthReached: 0, nodesExpanded: 0, elapsedMs: elapsed(clock, startMs), fastPathUsed: true, fastPathReason: "no_candidates", timedOut: false, perCandidateLookaheadScore: [], explanation: "No candidate actions supplied; fast path returned immediately." };
  }
  const goalForm = compileGoalForm(input.goal, input.goalAtoms);
  const roots: PrepRoot[] = input.candidates.map((candidate) => ({
    candidate, ...resolveSafetyAuth(candidate, input.environment, input.factIndex, allowLasting, blockLasting),
    reliability: computeBetaBernoulliReliability(candidate.rule.provenance.supportCount, candidate.rule.provenance.logicalCounterexampleCount).posterior
  })).sort((l, r) => l.authorized !== r.authorized ? (l.authorized ? -1 : 1) : l.candidate.baseScore !== r.candidate.baseScore ? r.candidate.baseScore - l.candidate.baseScore : compareCodeUnits(l.candidate.rule.id, r.candidate.rule.id) || compareCodeUnits(l.candidate.actionKey, r.candidate.actionKey));
  const authorizedRoots = roots.filter((r) => r.authorized);
  if (authorizedRoots.length === 0) {
    return { status: "blocked_all_lasting", bestTrajectory: [], bestTrajectoryGoalTruth: "unknown", bestTrajectoryReliability: 0, bestTrajectoryScore: Number.NEGATIVE_INFINITY, depthReached: 0, nodesExpanded: 0, elapsedMs: elapsed(clock, startMs), fastPathUsed: true, fastPathReason: "all_candidates_lasting_blocked", timedOut: false, perCandidateLookaheadScore: roots.map((r) => makeSummary(r, undefined, 0, goalForm.totalAtomCount, false)), explanation: "All candidate actions are unauthorized lasting actions (fail-closed)." };
  }
  if (goalForm.branches.length === 0 || authorizedRoots.length === 1) {
    const w = authorizedRoots[0]!;
    const isNoGoal = goalForm.branches.length === 0;
    const margin = isNoGoal ? 0 : safetyMarginOf(w.effectiveSafety, false);
    const score = roundScore(margin + baseBonusOf(w.candidate.baseScore));
    const summaries = roots.map((r) => !r.authorized || isNoGoal ? makeSummary(r, undefined, 0, goalForm.totalAtomCount, false) : { ...makeSummary(r, undefined, 0, goalForm.totalAtomCount, false), lookaheadScore: score, safetyMargin: margin, reason: "Single authorized candidate; fast path bypassed multi-step expansion." });
    return { status: isNoGoal ? "no_goal" : "selected", selectedCandidate: w.candidate, selectedRuleId: w.candidate.rule.id, selectedActionKey: w.candidate.actionKey, bestTrajectory: [], bestTrajectoryGoalTruth: "unknown", bestTrajectoryReliability: w.reliability, bestTrajectoryScore: score, depthReached: 0, nodesExpanded: 0, elapsedMs: elapsed(clock, startMs), fastPathUsed: true, ...(isNoGoal ? {} : { fastPathReason: "single_candidate" as const }), timedOut: false, perCandidateLookaheadScore: summaries, explanation: isNoGoal ? `No goal clauses supplied; selected highest base-score safe candidate "${w.candidate.rule.id}".` : `Single authorized candidate "${w.candidate.rule.id}" selected via fast path.` };
  }

  const rootState = createRootState(input);
  const bestByRoot = new Map<number, TrajEval>();
  const frontier: SearchNode[] = [];
  const pruned = new Set<number>();
  let nodesExpanded = 0;
  let depthReached = 0;
  let timedOut = false;

  const projectRoot = (idx: number): SearchNode | undefined => {
    const r = roots[idx];
    if (r === undefined || !r.authorized) return undefined;
    const projected = projectOntoOverlay(rootState, r.candidate);
    const { state, appliedCount } = projected ?? { state: rootState, appliedCount: 0 };
    const ge = evalGoal(goalForm, state);
    const step = makeStep(1, r.candidate, r.effectiveSafety, r.reliability, r.reliability, ge, appliedCount);
    const ev = scoreTrajectory(idx, r, [step], ge, r.reliability, r.effectiveSafety, r.effectiveSafety === "lasting", budget.discountGamma);
    bestByRoot.set(idx, ev);
    nodesExpanded += 1;
    depthReached = Math.max(depthReached, 1);
    return { rootIndex: idx, depth: 1, state, trajectory: [step], visitedActionKeys: new Set([r.candidate.actionKey]), cumulativeReliability: r.reliability, worstSafety: r.effectiveSafety, containsLasting: r.effectiveSafety === "lasting", eval: ev, ruleOrderTie: r.candidate.rule.id, actionOrderTie: r.candidate.actionKey };
  };

  const first = projectRoot(0);
  if (first !== undefined && roots[0]!.effectiveSafety !== "lasting" && first.eval.goalEval.truth === "true" && roots[0]!.reliability >= LOOKAHEAD_FAST_PATH_MIN_RELIABILITY) {
    return { status: "selected", selectedCandidate: roots[0]!.candidate, selectedRuleId: roots[0]!.candidate.rule.id, selectedActionKey: roots[0]!.candidate.actionKey, bestTrajectory: first.trajectory, bestTrajectoryGoalTruth: "true", bestTrajectoryReliability: first.eval.cumulativeReliability, bestTrajectoryScore: first.eval.totalScore, depthReached: 1, nodesExpanded: 1, elapsedMs: elapsed(clock, startMs), fastPathUsed: true, fastPathReason: "depth1_goal_high_confidence", timedOut: false, perCandidateLookaheadScore: roots.map((r, i) => makeSummary(r, i === 0 ? first.eval : undefined, 0, goalForm.totalAtomCount, false)), explanation: `Fast path: "${roots[0]!.candidate.rule.id}" achieves goal at depth 1 with reliability ${String(roots[0]!.reliability)}.` };
  }
  if (first !== undefined && first.eval.goalEval.truth !== "true" && !first.containsLasting && budget.maxDepth > 1) frontier.push(first);

  let seenAuth = 1;
  for (let i = 1; i < roots.length; i += 1) {
    if (roots[i] === undefined || !roots[i]!.authorized) continue;
    if (seenAuth >= budget.branchingFactor) {
      pruned.add(i);
      continue;
    }
    seenAuth += 1;
    if (nodesExpanded >= budget.maxExpansions) break;
    if (clock() - startMs >= budget.timeBudgetMs) {
      timedOut = true;
      break;
    }
    const n = projectRoot(i);
    if (n !== undefined && n.eval.goalEval.truth !== "true" && !n.containsLasting && budget.maxDepth > 1) frontier.push(n);
  }

  if (frontier.length > 0 && nodesExpanded < budget.maxExpansions && !timedOut) {
    const rulePool = collectRulePool(input, goalForm.goalPredicates, allowLasting, blockLasting);
    const seenFp = new Map<number, Set<string>>();
    for (const n of frontier) {
      if (n.state.stateFingerprint.length > 0) seenFp.set(n.rootIndex, new Set([`${String(n.depth)}:${n.state.stateFingerprint}`]));
    }
    let frontierDirty = true;
    while (frontier.length > 0 && nodesExpanded < budget.maxExpansions && !timedOut) {
      if (clock() - startMs >= budget.timeBudgetMs) {
        timedOut = true;
        break;
      }
      if (frontierDirty) {
        frontier.sort(compareFrontier);
        frontierDirty = false;
      }
      const cur = frontier.shift();
      if (cur === undefined || cur.depth >= budget.maxDepth) continue;
      let rs = seenFp.get(cur.rootIndex);
      if (rs === undefined) {
        rs = new Set<string>();
        seenFp.set(cur.rootIndex, rs);
      }
      for (const s of expandSuccessors(cur.state, cur.visitedActionKeys, rulePool, budget.branchingFactor, allowLasting, blockLasting, input.factIndex.workingMemory)) {
        if (nodesExpanded >= budget.maxExpansions) break;
        if (clock() - startMs >= budget.timeBudgetMs) {
          timedOut = true;
          break;
        }
        const nextDepth = cur.depth + 1;
        const projected = projectOntoOverlay(cur.state, s.candidate, rs, nextDepth);
        if (projected === undefined) continue;
        const { state: nextState, appliedCount } = projected;
        const ge = evalGoal(goalForm, nextState);
        const nextRel = cur.cumulativeReliability * s.reliability;
        const nextWorst = maxSafety(cur.worstSafety, s.safety);
        const nextLasting = cur.containsLasting || s.safety === "lasting";
        const nextTraj = [...cur.trajectory, makeStep(nextDepth, s.candidate, s.safety, s.reliability, nextRel, ge, appliedCount)];
        const rootC = roots[cur.rootIndex]!;
        const ev = scoreTrajectory(cur.rootIndex, rootC, nextTraj, ge, nextRel, nextWorst, nextLasting, budget.discountGamma);
        nodesExpanded += 1;
        depthReached = Math.max(depthReached, nextDepth);
        const prev = bestByRoot.get(cur.rootIndex);
        if (prev === undefined || compareRank(ev.goalEval.truth, ev.containsLasting, ev.totalScore, rootC.candidate.rule.id, rootC.candidate.actionKey, prev.goalEval.truth, prev.containsLasting, prev.totalScore, rootC.candidate.rule.id, rootC.candidate.actionKey) < 0) bestByRoot.set(cur.rootIndex, ev);
        if (ge.truth !== "true" && !nextLasting && nextDepth < budget.maxDepth) {
          frontier.push({ rootIndex: cur.rootIndex, depth: nextDepth, state: nextState, trajectory: nextTraj, visitedActionKeys: new Set([...cur.visitedActionKeys, s.candidate.actionKey]), cumulativeReliability: nextRel, worstSafety: nextWorst, containsLasting: nextLasting, eval: ev, ruleOrderTie: `${cur.ruleOrderTie}>${s.candidate.rule.id}`, actionOrderTie: `${cur.actionOrderTie}>${s.candidate.actionKey}` });
          frontierDirty = true;
        }
      }
    }
  }

  let anyGoal = false;
  for (const ev of bestByRoot.values()) {
    if (ev.goalEval.truth === "true") anyGoal = true;
  }
  const bonuses = anyGoal ? new Map<number, number>() : computeInfoGain(input, bestByRoot, roots);
  const summaries = roots.map((r, i) => makeSummary(r, bestByRoot.get(i), bonuses.get(i) ?? 0, goalForm.totalAtomCount, pruned.has(i))).sort(compareSummaries);
  const win = summaries[0]!;
  const winRoot = roots.find((r) => r.authorized && r.candidate.rule.id === win.ruleId && r.candidate.actionKey === win.actionKey)!;
  return {
    status: "selected", selectedCandidate: winRoot.candidate, selectedRuleId: win.ruleId, selectedActionKey: win.actionKey,
    bestTrajectory: win.bestTrajectory, bestTrajectoryGoalTruth: win.goalTruth, bestTrajectoryReliability: win.reliability,
    bestTrajectoryScore: win.lookaheadScore, depthReached, nodesExpanded, elapsedMs: elapsed(clock, startMs),
    fastPathUsed: false, timedOut, perCandidateLookaheadScore: summaries,
    explanation: `Selected "${win.ruleId}" (score=${String(win.lookaheadScore)}, nodes=${String(nodesExpanded)}, depth=${String(depthReached)}): ${win.reason}`
  };
}
