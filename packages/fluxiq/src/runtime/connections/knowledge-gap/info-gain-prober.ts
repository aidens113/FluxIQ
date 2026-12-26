import type {
  ConditionClause, EvidenceGrade, FactAtom, GoalFilterExpr, GoalSpec, MethodRule, TransitionRule
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { analyzeText } from "../grounding/index.ts";
import type { InferenceState } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import type { SafeProbeCandidate } from "./types.ts";

export const MAX_INFO_GAIN_HYPOTHESES = 16;
export const NOVEL_HYPOTHESIS_ID = "h_novel";
export const READ_ONLY_PROBE_COST = 1.0;
export const REVERSIBLE_PROBE_COST = 1.5;
/** Passive probes tried at an unchanged state before deprioritizing further passive probes. */
export const PASSIVE_READ_DEPRIORITIZE_THRESHOLD = 1;
/** Modest goal-score bonus for closed disclosure controls once passive probes are deprioritized. */
export const CLOSED_DISCLOSURE_PROBE_BONUS = 3;
/** Action names treated as passive observation probes regardless of declared return kind. */
export const PASSIVE_PROBE_ACTIONS: ReadonlySet<string> = new Set<string>([
  "read",
  "hover",
  "focus",
  "inspect"
]);

const EIG_TIE_EPSILON = 1e-9;
const MIN_NOVEL_PRIOR_MASS = 0.1;
const MAX_NOVEL_PRIOR_MASS = 0.45;
const STOP_WORDS = new Set<string>([
  "a", "an", "the", "of", "to", "in", "for", "and", "or", "by", "on",
  "is", "at", "as", "be", "with", "from", "into", "that", "this", "all"
]);
const STRUCTURAL_PREDICATES = new Set<string>([
  "node_attr", "offers_action", "phrase_concept", "node_present", "child_of", "view_context"
]);
const EVIDENCE_GRADE_WEIGHT: Readonly<Record<EvidenceGrade, number>> = {
  validated: 1.5, promoted: 1.35, observed_fact: 1.25, corroborated: 1.15,
  needs_refinement: 0.8, hypothesis: 0.75, linguistic_hypothesis: 0.65, refuted: 0.0
};

export type InfoGainProbeInputEntry = { readonly candidate: SafeProbeCandidate; readonly goalScore: number; readonly isReadOnly: boolean };
export type ProbeHypothesis = {
  readonly id: string;
  readonly source: "rule" | "affordance" | "novel";
  readonly prior: number;
  readonly actions: readonly string[];
  readonly concepts: readonly string[];
  readonly roleHints: readonly string[];
  readonly expectsData: boolean;
  readonly expectsStateDiff: boolean;
  readonly ruleId?: string;
};
type OutcomeDistribution = readonly [number, number, number];
export type InfoGainRankedProbe = {
  readonly candidate: SafeProbeCandidate; readonly goalScore: number; readonly isReadOnly: boolean;
  readonly cost: number; readonly eigBits: number; readonly eigPerCost: number;
  readonly expectedDiffSplit: number; readonly matchedHypothesisCount: number; readonly totalHypotheses: number;
};
export type BuildHypothesisSpaceInput = {
  readonly environment: Environment; readonly workingMemory: WorkingMemoryState;
  readonly candidates: readonly InfoGainProbeInputEntry[]; readonly knowledgeBase?: CompiledKnowledgeBase;
  readonly goal?: GoalSpec; readonly inferenceState?: InferenceState; readonly maxHypotheses?: number;
};
export type RankSafeProbesByInfoGainInput = BuildHypothesisSpaceInput & {
  readonly hypotheses?: readonly ProbeHypothesis[];
  readonly goalPriorWeight?: number;
  readonly triedProbeKeys?: ReadonlySet<string>;
};

/** Returns true when `actionName` is a passive observation or data-returning action. */
export function isPassiveProbeAction(actionName: string, environment: Environment): boolean {
  if (PASSIVE_PROBE_ACTIONS.has(actionName)) {
    return true;
  }
  if (!Object.hasOwn(environment.actions, actionName)) {
    return false;
  }
  return environment.actions[actionName]?.returns === "data";
}

/**
 * Counts passive probes already recorded in `triedProbeKeys` at `stateSignature`,
 * parsing `buildSafeProbeKey` format (`${stateSignature}::${action}::${targetNodeId}::${params}`).
 */
export function countTriedPassiveProbesAtState(
  triedProbeKeys: ReadonlySet<string>,
  stateSignature: string,
  environment: Environment
): number {
  const prefix = `${stateSignature}::`;
  let count = 0;
  for (const probeKey of triedProbeKeys) {
    if (!probeKey.startsWith(prefix)) {
      continue;
    }
    const actionAndRest = probeKey.slice(prefix.length);
    const sepIndex = actionAndRest.indexOf("::");
    const actionName = sepIndex >= 0 ? actionAndRest.slice(0, sepIndex) : actionAndRest;
    if (actionName.length > 0 && isPassiveProbeAction(actionName, environment)) {
      count += 1;
    }
  }
  return count;
}

function isClosedDisclosureNode(node: WorkingMemoryNodeSnapshot | undefined): boolean {
  if (node === undefined) {
    return false;
  }
  return (
    node.attributes.closed === true ||
    node.attributes.expanded === false ||
    node.attributes.open === false
  );
}

function addTokens(text: string, out: Set<string>): void {
  const analyzed = analyzeText(text);
  for (const token of [...analyzed.tokens, ...analyzed.lemmas]) {
    if (token.length > 1 && !STOP_WORDS.has(token)) out.add(token);
  }
}

function collectFilterTerms(expr: GoalFilterExpr, out: Set<string>): void {
  if (expr.kind === "and" || expr.kind === "or") {
    for (const child of expr.exprs) collectFilterTerms(child, out);
  } else if (expr.kind === "not") {
    collectFilterTerms(expr.expr, out);
  } else {
    addTokens(expr.field, out);
    for (const targetField of expr.targetFields ?? []) addTokens(targetField, out);
    if (expr.value.kind === "literal" && typeof expr.value.value === "string") addTokens(expr.value.value, out);
  }
}

function collectGoalTerms(goal: GoalSpec | undefined): ReadonlySet<string> {
  const terms = new Set<string>();
  const visit = (spec: GoalSpec): void => {
    for (const [k, v] of Object.entries(spec.inputBindings ?? {})) {
      addTokens(k, terms);
      if (typeof v === "string") addTokens(v, terms);
    }
    for (const c of spec.constraints ?? []) {
      addTokens(c.field, terms);
      if (c.value.kind === "literal" && typeof c.value.value === "string") addTokens(c.value.value, terms);
    }
    if (spec.kind === "achieve_facts") {
      for (const clause of spec.facts) {
        addTokens(clause.atom.predicate, terms);
        for (const arg of clause.atom.args) {
          if (arg.kind === "literal" && typeof arg.value === "string") addTokens(arg.value, terms);
        }
      }
    } else if (spec.kind === "extract_data") {
      for (const field of spec.fields) addTokens(field, terms);
      if (spec.extraction?.sourceHint !== undefined) addTokens(spec.extraction.sourceHint, terms);
      if (spec.filter !== undefined) collectFilterTerms(spec.filter, terms);
    } else if (spec.kind === "sequence") {
      for (const step of spec.steps) visit(step);
    } else if (spec.kind === "any_of") {
      for (const alt of spec.alternatives) visit(alt);
    } else {
      visit(spec.source);
      visit(spec.itemGoal);
    }
  };
  if (goal !== undefined) visit(goal);
  return terms;
}

function extractAtomSignals(atom: FactAtom, concepts: Set<string>, roleHints: Set<string>): void {
  const isStructural = STRUCTURAL_PREDICATES.has(atom.predicate);
  if (!isStructural) addTokens(atom.predicate, concepts);
  const slot = atom.args[1];
  const val = atom.args[2];
  if (atom.predicate === "node_attr" && slot?.kind === "literal" && (slot.value === "role" || slot.value === "kind")) {
    if (val?.kind === "literal" && typeof val.value === "string") addTokens(val.value, roleHints);
    return;
  }
  const startIdx = atom.predicate === "node_attr" && atom.args.length >= 3 ? 2 : isStructural ? 1 : 0;
  for (let i = startIdx; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (arg?.kind === "literal" && typeof arg.value === "string") addTokens(arg.value, concepts);
  }
}

function collectClauseSignals(clauses: readonly ConditionClause[], concepts: Set<string>, roleHints: Set<string>): void {
  for (const clause of clauses) extractAtomSignals(clause.atom, concepts, roleHints);
}

function extractNodeSignals(
  node: WorkingMemoryNodeSnapshot | undefined,
  workingMemory: WorkingMemoryState
): { readonly concepts: ReadonlySet<string>; readonly roles: ReadonlySet<string> } {
  const concepts = new Set<string>();
  const roles = new Set<string>();
  if (node === undefined) return { concepts, roles };
  for (const [attrName, attrValue] of Object.entries(node.attributes)) {
    if (typeof attrValue === "string" && attrValue.trim().length > 0) {
      addTokens(attrValue, attrName === "role" || attrName === "kind" ? roles : concepts);
    }
  }
  for (const obs of workingMemory.observationsByNodeId.get(node.nodeId) ?? []) {
    const arg = obs.args[1];
    if (obs.predicate === "phrase_concept" && arg?.kind === "literal" && typeof arg.value === "string") {
      concepts.add(arg.value.toLowerCase());
    }
  }
  return { concepts, roles };
}

function hypothesisCoverage(nodeTerms: ReadonlySet<string>, hypTerms: readonly string[]): number {
  if (hypTerms.length === 0 || nodeTerms.size === 0) return 0;
  let hits = 0;
  for (const item of hypTerms) {
    if (nodeTerms.has(item)) hits += 1;
  }
  return hits / hypTerms.length;
}

function shannonEntropyBits(probabilities: readonly number[]): number {
  let entropy = 0;
  for (const p of probabilities) {
    if (p > 0) entropy -= p * Math.log2(p);
  }
  return entropy;
}

function scoreRulePrior(
  rule: TransitionRule | MethodRule,
  environment: Environment,
  goalTerms: ReadonlySet<string>,
  candidateActions: ReadonlySet<string>,
  concepts: ReadonlySet<string>
): number {
  const gradeWeight = rule.enabled === false ? 0 : EVIDENCE_GRADE_WEIGHT[rule.evidenceGrade];
  if (gradeWeight <= 0) return 0;
  let overlap = 0;
  for (const concept of concepts) {
    if (goalTerms.has(concept)) overlap += 1;
  }
  let actionBoost = overlap > 0 ? 1.0 : 0.25;
  if (rule.kind === "transition") {
    if (rule.safety === "lasting" || !Object.hasOwn(environment.actions, rule.do.action)) return 0;
    actionBoost = candidateActions.has(rule.do.action) ? 1.5 : 0;
  }
  return (1 + overlap * 0.75 + actionBoost) * gradeWeight * Math.log2(Math.max(1, rule.provenance.supportCount) + 1) / (1 + Math.max(0, rule.provenance.logicalCounterexampleCount));
}

/** Builds a bounded (`K <= 16` + `h_novel`) deterministic hypothesis distribution for safe probing. */
export function buildHypothesisSpace(input: BuildHypothesisSpaceInput): readonly ProbeHypothesis[] {
  const { environment, workingMemory, candidates, goal, inferenceState } = input;
  const effectiveKb = input.knowledgeBase ?? inferenceState?.kb;
  const maxHypotheses = Math.max(1, Math.min(MAX_INFO_GAIN_HYPOTHESES, input.maxHypotheses ?? MAX_INFO_GAIN_HYPOTHESES));
  const goalTerms = collectGoalTerms(goal);
  const candidateActions = new Set<string>(candidates.map((entry) => entry.candidate.action));
  const weighted: Array<{ readonly weight: number; readonly hypothesis: Omit<ProbeHypothesis, "prior"> }> = [];

  if (effectiveKb !== undefined) {
    const pushRule = (rule: TransitionRule | MethodRule): void => {
      const concepts = new Set<string>();
      const roleHints = new Set<string>();
      if (rule.kind === "method") extractAtomSignals(rule.goal, concepts, roleHints);
      collectClauseSignals(rule.when, concepts, roleHints);
      if (rule.kind === "transition" && concepts.size === 0 && roleHints.size === 0 && rule.name !== undefined) addTokens(rule.name, concepts);
      const weight = scoreRulePrior(rule, environment, goalTerms, candidateActions, concepts);
      if (weight <= 0) return;
      const decl = rule.kind === "transition" ? environment.actions[rule.do.action] : undefined;
      weighted.push({
        weight,
        hypothesis: {
          id: rule.kind === "transition" ? `rule:${rule.id}` : `method:${rule.id}`,
          source: "rule",
          actions: rule.kind === "transition" ? [rule.do.action] : [],
          concepts: [...concepts].sort(compareCodeUnits),
          roleHints: [...roleHints].sort(compareCodeUnits),
          expectsData: rule.kind === "transition" ? decl?.returns === "data" : goal?.kind === "extract_data" || goal?.kind === "for_each",
          expectsStateDiff: rule.kind === "transition" ? decl?.returns === "view" || rule.expect.length > 0 : true,
          ruleId: rule.id
        }
      });
    };
    for (const rule of effectiveKb.transitionRules) pushRule(rule);
    for (const rule of effectiveKb.methodRules) pushRule(rule);
  }

  const affordanceMap = new Map<string, { weight: number; action: string; concepts: Set<string>; roles: Set<string>; expectsData: boolean; expectsStateDiff: boolean }>();
  for (const entry of candidates) {
    if (entry.candidate.safety === "lasting") continue;
    const node = entry.candidate.targetNodeId !== undefined ? workingMemory.nodes.get(entry.candidate.targetNodeId) : undefined;
    const { concepts, roles } = extractNodeSignals(node, workingMemory);
    const groupKey = `aff:${entry.candidate.action}:${[...roles].sort(compareCodeUnits).join(",") || "view"}:${[...concepts].sort(compareCodeUnits).slice(0, 3).join(",") || "generic"}`;
    const entryWeight = Math.max(0.25, entry.goalScore + 2);
    const existing = affordanceMap.get(groupKey);
    if (existing !== undefined) existing.weight = Math.max(existing.weight, entryWeight);
    else affordanceMap.set(groupKey, { weight: entryWeight, action: entry.candidate.action, concepts: new Set(concepts), roles: new Set(roles), expectsData: entry.isReadOnly, expectsStateDiff: !entry.isReadOnly });
  }
  for (const [id, g] of affordanceMap) {
    weighted.push({
      weight: g.weight,
      hypothesis: { id, source: "affordance", actions: [g.action], concepts: [...g.concepts].sort(compareCodeUnits), roleHints: [...g.roles].sort(compareCodeUnits), expectsData: g.expectsData, expectsStateDiff: g.expectsStateDiff }
    });
  }

  weighted.sort((l, r) => (l.weight !== r.weight ? r.weight - l.weight : compareCodeUnits(l.hypothesis.id, r.hypothesis.id)));
  const top = weighted.slice(0, maxHypotheses);
  const sumTop = top.reduce((acc, item) => acc + item.weight, 0);
  if (sumTop <= 0) {
    return [{ id: NOVEL_HYPOTHESIS_ID, source: "novel", prior: 1.0, actions: [], concepts: [], roleHints: [], expectsData: false, expectsStateDiff: true }];
  }
  const novelPrior = Math.min(MAX_NOVEL_PRIOR_MASS, Math.max(MIN_NOVEL_PRIOR_MASS, 1 / (1 + sumTop / 4)));
  const knownMass = 1 - novelPrior;
  return [
    ...top.map((item) => ({ ...item.hypothesis, prior: (item.weight / sumTop) * knownMass })),
    { id: NOVEL_HYPOTHESIS_ID, source: "novel", prior: novelPrior, actions: [], concepts: [], roleHints: [], expectsData: false, expectsStateDiff: true }
  ];
}

function computeAlignment(
  h: ProbeHypothesis,
  entry: InfoGainProbeInputEntry,
  nodeSignals: { readonly concepts: ReadonlySet<string>; readonly roles: ReadonlySet<string> },
  isSubtypeOf?: (child: string, ancestor: string) => boolean
): number {
  if (h.source === "novel") return 0;
  const actionScore = h.actions.length === 0
    ? 0.25
    : h.actions.includes(entry.candidate.action)
      ? 1.0
      : isSubtypeOf !== undefined && h.actions.some((a) => isSubtypeOf(entry.candidate.action, a)) ? 0.75 : 0;
  if (h.roleHints.length === 0 && h.concepts.length === 0) return actionScore;
  const conceptCov = hypothesisCoverage(nodeSignals.concepts, h.concepts);
  const roleCov = hypothesisCoverage(nodeSignals.roles, h.roleHints);
  const structural = h.roleHints.length > 0 ? roleCov * 0.45 + conceptCov * 0.55 : conceptCov;
  return structural === 0 ? Math.min(1, actionScore * 0.15) : Math.min(1, Math.max(0, actionScore * 0.4 + structural * 0.6));
}

function outcomeLikelihood(h: ProbeHypothesis, entry: InfoGainProbeInputEntry, alignment: number): OutcomeDistribution {
  if (h.source === "novel") return entry.isReadOnly ? [0.45, 0.4, 0.15] : [0.4, 0.15, 0.45];
  const [hitData, hitState] = h.expectsData && entry.isReadOnly
    ? [0.8, 0.1]
    : h.expectsStateDiff && !entry.isReadOnly
      ? [0.1, 0.8]
      : h.expectsData && !h.expectsStateDiff
        ? [0.65, 0.25]
        : h.expectsStateDiff && !h.expectsData ? [0.25, 0.65] : [0.45, 0.45];
  const inv = 1 - alignment;
  return [inv * 0.85 + alignment * 0.1, inv * 0.08 + alignment * hitData, inv * 0.07 + alignment * hitState];
}

/** Ranks non-lasting safe probes by Shannon Expected Information Gain per unit cost (`(H(before) - E[H(after|probe)]) / cost`). */
export function rankSafeProbesByInfoGain(input: RankSafeProbesByInfoGainInput): readonly InfoGainRankedProbe[] {
  const safeEntries = input.candidates.filter((entry) => entry.candidate.safety !== "lasting");
  if (safeEntries.length === 0) return [];
  const effectiveKb = input.knowledgeBase ?? input.inferenceState?.kb;
  const hypotheses = input.hypotheses ?? buildHypothesisSpace({ ...input, candidates: safeEntries });
  const totalHypotheses = hypotheses.length;
  const priorSum = hypotheses.reduce((acc, h) => acc + Math.max(0, h.prior), 0);
  const priors = priorSum > 0 ? hypotheses.map((h) => Math.max(0, h.prior) / priorSum) : hypotheses.map(() => 1 / Math.max(1, totalHypotheses));
  const entropyBefore = shannonEntropyBits(priors);

  const passiveTriedCount = input.triedProbeKeys !== undefined
    ? countTriedPassiveProbesAtState(
        input.triedProbeKeys,
        input.workingMemory.stateSignature,
        input.environment
      )
    : 0;
  const hasNonPassiveSafe = safeEntries.some(
    (entry) => !entry.isReadOnly && !isPassiveProbeAction(entry.candidate.action, input.environment)
  );
  const deprioritizePassive =
    passiveTriedCount >= PASSIVE_READ_DEPRIORITIZE_THRESHOLD && hasNonPassiveSafe;

  const wrapped = safeEntries.map((entry) => {
    const cost = entry.isReadOnly ? READ_ONLY_PROBE_COST : REVERSIBLE_PROBE_COST;
    const node = entry.candidate.targetNodeId !== undefined ? input.workingMemory.nodes.get(entry.candidate.targetNodeId) : undefined;
    const nodeSignals = extractNodeSignals(node, input.workingMemory);
    let matchedHypothesisCount = 0;
    const likelihoods = hypotheses.map((h) => {
      const alignment = computeAlignment(h, entry, nodeSignals, effectiveKb?.isSubtypeOf);
      if (alignment >= 0.5) matchedHypothesisCount += 1;
      return outcomeLikelihood(h, entry, alignment);
    });
    const marginals = [0, 0, 0];
    for (let i = 0; i < totalHypotheses; i += 1) {
      marginals[0] = marginals[0]! + priors[i]! * likelihoods[i]![0];
      marginals[1] = marginals[1]! + priors[i]! * likelihoods[i]![1];
      marginals[2] = marginals[2]! + priors[i]! * likelihoods[i]![2];
    }
    let expectedEntropyAfter = 0;
    for (let o = 0; o < 3; o += 1) {
      const m = marginals[o]!;
      if (m > 0) expectedEntropyAfter += m * shannonEntropyBits(priors.map((p, i) => (p * likelihoods[i]![o]!) / m));
    }
    const eigBits = Math.max(0, entropyBefore - expectedEntropyAfter);
    const isPassive = entry.isReadOnly || isPassiveProbeAction(entry.candidate.action, input.environment);
    const isClosedDisclosure = isClosedDisclosureNode(node);
    const ranked: InfoGainRankedProbe = {
      candidate: entry.candidate, goalScore: entry.goalScore, isReadOnly: entry.isReadOnly, cost,
      eigBits, eigPerCost: eigBits / cost, expectedDiffSplit: Math.min(marginals[0]!, marginals[1]! + marginals[2]!),
      matchedHypothesisCount, totalHypotheses
    };
    return { ranked, isPassive, isClosedDisclosure };
  });

  const goalWeight = input.goalPriorWeight ?? 0;
  wrapped.sort((l, r) => {
    if (deprioritizePassive && l.isPassive !== r.isPassive) {
      return l.isPassive ? 1 : -1;
    }
    const bonusL = deprioritizePassive && !l.isPassive && l.isClosedDisclosure
      ? CLOSED_DISCLOSURE_PROBE_BONUS
      : 0;
    const bonusR = deprioritizePassive && !r.isPassive && r.isClosedDisclosure
      ? CLOSED_DISCLOSURE_PROBE_BONUS
      : 0;
    const scoreL = l.ranked.eigPerCost + (goalWeight > 0 ? (goalWeight * Math.max(0, l.ranked.goalScore + bonusL)) / l.ranked.cost : 0);
    const scoreR = r.ranked.eigPerCost + (goalWeight > 0 ? (goalWeight * Math.max(0, r.ranked.goalScore + bonusR)) / r.ranked.cost : 0);
    const scoreDelta = scoreR - scoreL;
    if (Math.abs(scoreDelta) > EIG_TIE_EPSILON) return scoreDelta;
    if (deprioritizePassive && !l.isPassive && !r.isPassive && l.isClosedDisclosure !== r.isClosedDisclosure) {
      return l.isClosedDisclosure ? -1 : 1;
    }
    if (l.ranked.goalScore !== r.ranked.goalScore) return r.ranked.goalScore - l.ranked.goalScore;
    if (l.ranked.isReadOnly !== r.ranked.isReadOnly) return l.ranked.isReadOnly ? -1 : 1;
    const byAction = compareCodeUnits(l.ranked.candidate.action, r.ranked.candidate.action);
    return byAction !== 0
      ? byAction
      : compareCodeUnits(l.ranked.candidate.targetNodeId ?? "", r.ranked.candidate.targetNodeId ?? "");
  });
  return wrapped.map((item) => item.ranked);
}
