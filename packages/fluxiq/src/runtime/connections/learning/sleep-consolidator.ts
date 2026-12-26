import {
  connectionRuleSchema,
  serializeCanonicalJson,
  type ActionSafetyLevel,
  type ConditionClause,
  type ConnectionRule,
  type FactAtom,
  type FactRule,
  type FactTerm,
  type KnowledgeLayer,
  type MethodRule,
  type TransitionExpectation,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";
import type { OfflineTraceBundle } from "../benchmarks/index.ts";
import { compareCodeUnits, isSecretAttributeName } from "../knowledge-base/index.ts";
import { computeBetaBernoulliReliability } from "../planner/index.ts";
import { relationalClauseKey } from "./mdl-abstraction.ts";

const DEFAULT_MIN_RELIABILITY = 0.5;
const DEFAULT_GRADUATION_MIN_RELIABILITY = 0.6;
const DEFAULT_MAX_CONTRADICTIONS = 2;
const DEFAULT_MIN_DISTINCT_CONTEXTS = 2;
const DEFAULT_MIN_RETAINED_CLAUSES = 1;
const PRECISION_FACTOR = 10_000;
const DIGEST_SLICE_LENGTH = 12;
const CARD_MIN_DIGITS = 13;
const CARD_MAX_DIGITS = 19;
const PHONE_MIN_DIGITS = 7;
const PHONE_MAX_DIGITS = 15;
const OPAQUE_TOKEN_MIN_LENGTH = 24;

const SAFETY_RANK: Readonly<Record<ActionSafetyLevel, number>> = { read_only: 0, reversible: 1, lasting: 2 };
const EXTRA_SECRET_TOKENS = new Set(["jwt", "iban", "swift", "dob", "sessionid", "authsecret", "clientsecret", "creditcard", "bankaccount", "taxid"]);
const EXTRA_SECRET_PAIRS = new Set(["session:id", "session:key", "client:secret", "auth:secret", "refresh:key", "credit:card", "bank:account", "tax:id", "birth:date", "date:birth"]);

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const UUID_PATTERN = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/;
const PHONE_PATTERNS = [
  /(?<!\w)\+\d{1,3}(?:[\s().-]*\d){6,14}(?!\d)/,
  /(?<!\d)(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/,
  /(?<!\d)\d{3}[\s.-]\d{4}(?!\d)/
] as const;
const CARD_CANDIDATE_PATTERN = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const PREFIXED_TOKEN_PATTERN = /(?:^|[^A-Za-z0-9])(?:sk|pk|ghp|gho|ghs|glpat|xox[baprs]|AKIA|sess|session|tok|sid|bearer|jwt)[_-][A-Za-z0-9._-]{8,}/i;
const LONG_HEX_PATTERN = /(?<![A-Za-z0-9])[0-9a-fA-F]{24,}(?![A-Za-z0-9])/;
const INSTANCE_PREFIX_ID_PATTERN = /^(?:node|entity|ent|item|rec|record|user|usr|acct|account|order|ord|inv|invoice|ticket|doc|obj|ctx|sess)[-_:#][A-Za-z0-9]*\d[A-Za-z0-9]*$/i;
const NUMERIC_SUFFIX_ID_PATTERN = /[-_:]\d{4,}$/;
const BASE64_RUN_PATTERN = /^[A-Za-z0-9+/=_-]+$/;

/** Per-episode execution telemetry attached to a learned rule during offline consolidation. */
export type EpisodeRuleStats = {
  readonly ruleId: string;
  readonly successes: number;
  readonly failures: number;
  readonly contradictions?: number;
  readonly environmentFaults?: number;
  readonly contextKeys?: readonly string[];
  readonly lastSeenAtMs?: number;
};

/** Graduation transition label between memory layers. */
export type GraduationStage = "l2_5_to_l2" | "l2_to_l1_5";

/** Category emitted when the fail-closed privacy scrubber blocks a rule. */
export type PrivacyViolationKind =
  | "secret_attribute" | "pii_email" | "pii_phone" | "pii_card_digits"
  | "pii_uuid" | "pii_opaque_token" | "instance_entity_id";

/** Audit entry for one rule blocked by privacy and generalization scrubbing. */
export type PrivacyRejectionDetail = {
  readonly ruleId: string;
  readonly violations: readonly PrivacyViolationKind[];
  readonly reasons: readonly string[];
};

/** Input passed to the zero-regression replay verifier for one candidate merge group. */
export type SleepRegressionCheckInput = {
  readonly groupId: string;
  readonly candidateRule: ConnectionRule;
  readonly sourceRules: readonly ConnectionRule[];
  readonly baselineRules: readonly ConnectionRule[];
  readonly proposedRules: readonly ConnectionRule[];
  readonly traceBundles: readonly OfflineTraceBundle[];
};

/** Result returned by a zero-regression replay verifier. */
export type SleepRegressionCheckResult = {
  readonly ok: boolean;
  readonly regressedTraceIds?: readonly string[];
  readonly reason?: string;
};

export type SleepRegressionVerifier = (check: SleepRegressionCheckInput) => SleepRegressionCheckResult;
export type AsyncSleepRegressionVerifier = (check: SleepRegressionCheckInput) => SleepRegressionCheckResult | Promise<SleepRegressionCheckResult>;

/** Audit record describing one accepted consolidation and upward graduation merge. */
export type MergedRuleGroup = {
  readonly groupId: string;
  readonly graduationStage: GraduationStage;
  readonly sourceLayer: KnowledgeLayer;
  readonly targetLayer: KnowledgeLayer;
  readonly targetTier: "l2" | "l1_5";
  readonly sourceRuleIds: readonly string[];
  readonly graduatedRuleId: string;
  readonly distinctContextCount: number;
  readonly contextKeys: readonly string[];
  readonly commonClauseCount: number;
  readonly droppedClauseCount: number;
  readonly mergedSuccesses: number;
  readonly mergedFailures: number;
  readonly mergedReliability: number;
};

/** Audit record for one candidate merge automatically rolled back on trace regression. */
export type RolledBackMergeRecord = {
  readonly groupId: string;
  readonly graduationStage: GraduationStage;
  readonly candidateRuleId: string;
  readonly sourceRuleIds: readonly string[];
  readonly regressedTraceIds: readonly string[];
  readonly reason: string;
};

/** Aggregate counters emitted by offline sleep consolidation. */
export type SleepConsolidationStats = {
  readonly inputRuleCount: number;
  readonly retainedRuleCount: number;
  readonly graduatedRuleCount: number;
  readonly prunedRuleCount: number;
  readonly privacyRejectedRuleCount: number;
  readonly mergedGroupCount: number;
  readonly rolledBackMergeCount: number;
  readonly skippedNonDiscriminativeCount: number;
  readonly compressionRatio: number;
  readonly replayChecksExecuted: number;
};

/** Deterministic structured report produced by `consolidateRulesOffline`. */
export type SleepConsolidationReport = {
  readonly retainedRules: readonly ConnectionRule[];
  readonly graduatedRules: readonly ConnectionRule[];
  readonly prunedRuleIds: readonly string[];
  readonly privacyRejectedRuleIds: readonly string[];
  readonly privacyRejectionDetails: readonly PrivacyRejectionDetail[];
  readonly mergedGroups: readonly MergedRuleGroup[];
  readonly rolledBackMerges: readonly RolledBackMergeRecord[];
  readonly stats: SleepConsolidationStats;
};

/** Configuration accepted by `consolidateRulesOffline`. */
export type SleepConsolidationInput = {
  readonly rules: readonly ConnectionRule[];
  readonly episodeStats?: readonly EpisodeRuleStats[];
  readonly contextByRuleId?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  readonly minReliability?: number;
  readonly graduationMinReliability?: number;
  readonly maxContradictions?: number;
  readonly minDistinctContexts?: number;
  readonly minRetainedClauses?: number;
  readonly allowL1GlobalPromotion?: boolean;
  readonly idPrefix?: string;
  readonly nowMs?: number;
  readonly traceBundles?: readonly OfflineTraceBundle[];
  readonly verifyRegression?: SleepRegressionVerifier;
};

export type AsyncSleepConsolidationInput = Omit<SleepConsolidationInput, "verifyRegression"> & {
  readonly verifyRegression?: AsyncSleepRegressionVerifier;
};

type RuleMetrics = {
  readonly successes: number;
  readonly failures: number;
  readonly contradictions: number;
  readonly environmentFaults: number;
  readonly reliability: number;
  readonly contextKeys: readonly string[];
  readonly lastSeenAtMs: number;
};
type PrivacyViolation = { readonly kind: PrivacyViolationKind; readonly reason: string };
type ClusterEntry = {
  readonly rule: ConnectionRule;
  readonly metrics: RuleMetrics;
  readonly canonicalWhen: readonly ConditionClause[];
  readonly canonicalWhenByKey: ReadonlyMap<string, ConditionClause>;
  readonly canonicalPayload: unknown;
};
type CandidateMerge = {
  readonly group: MergedRuleGroup;
  readonly sourceRules: readonly ConnectionRule[];
  readonly candidateRule: ConnectionRule;
};
type PreparedConsolidation = {
  readonly inputRuleCount: number;
  readonly prunedRuleIds: readonly string[];
  readonly privacyRejectedRuleIds: readonly string[];
  readonly privacyRejectionDetails: readonly PrivacyRejectionDetail[];
  readonly ungroupedRetained: readonly ConnectionRule[];
  readonly candidateMerges: readonly CandidateMerge[];
  readonly skippedNonDiscriminativeCount: number;
  readonly traceBundles: readonly OfflineTraceBundle[];
};

const roundScore = (value: number): number => Math.round(value * PRECISION_FACTOR) / PRECISION_FACTOR;

function isSensitiveAttributeName(name: string): boolean {
  if (isSecretAttributeName(name)) return true;
  const tokens = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined) continue;
    if (EXTRA_SECRET_TOKENS.has(token)) return true;
    if (token.startsWith("pass") && token.endsWith("word") && token.length === 8) return true;
    const next = tokens[i + 1];
    if (next !== undefined && EXTRA_SECRET_PAIRS.has(`${token}:${next}`)) return true;
  }
  return false;
}

function hasCardLikeDigitRun(text: string): boolean {
  CARD_CANDIDATE_PATTERN.lastIndex = 0;
  for (let match = CARD_CANDIDATE_PATTERN.exec(text); match !== null; match = CARD_CANDIDATE_PATTERN.exec(text)) {
    const count = match[0].replace(/\D/g, "").length;
    if (count >= CARD_MIN_DIGITS && count <= CARD_MAX_DIGITS) return true;
  }
  return false;
}

function hasPhoneLiteral(text: string): boolean {
  for (const pattern of PHONE_PATTERNS) {
    const matched = pattern.exec(text);
    if (matched === null) continue;
    const count = matched[0].replace(/\D/g, "").length;
    if (count >= PHONE_MIN_DIGITS && count <= PHONE_MAX_DIGITS) return true;
  }
  return false;
}

function hasOpaqueTokenLiteral(text: string): boolean {
  if (JWT_PATTERN.test(text) || PREFIXED_TOKEN_PATTERN.test(text) || LONG_HEX_PATTERN.test(text)) return true;
  for (const part of text.split(/\s+/)) {
    if (part.length < OPAQUE_TOKEN_MIN_LENGTH || !BASE64_RUN_PATTERN.test(part)) continue;
    const hasDigit = /\d/.test(part);
    if (/[+/=]/.test(part) && hasDigit) return true;
    if (/[A-Z]/.test(part) && /[a-z]/.test(part) && hasDigit && !part.includes("_")) return true;
  }
  return false;
}

function scanStringLiteral(value: string, label: string, out: PrivacyViolation[]): void {
  if (EMAIL_PATTERN.test(value)) out.push({ kind: "pii_email", reason: `${label} contains an email literal.` });
  if (UUID_PATTERN.test(value)) out.push({ kind: "pii_uuid", reason: `${label} contains a UUID literal.` });
  if (hasCardLikeDigitRun(value)) out.push({ kind: "pii_card_digits", reason: `${label} contains a card-like digit run.` });
  if (hasPhoneLiteral(value)) out.push({ kind: "pii_phone", reason: `${label} contains a phone-number literal.` });
  if (hasOpaqueTokenLiteral(value)) out.push({ kind: "pii_opaque_token", reason: `${label} contains an opaque token literal.` });
  if (INSTANCE_PREFIX_ID_PATTERN.test(value) || NUMERIC_SUFFIX_ID_PATTERN.test(value)) {
    out.push({ kind: "instance_entity_id", reason: `${label} contains an instance-specific entity identifier.` });
  }
}

const scanAttr = (name: string, label: string, out: PrivacyViolation[]): void => {
  if (isSensitiveAttributeName(name)) out.push({ kind: "secret_attribute", reason: `${label} references secret-pattern attribute "${name}".` });
};

function scanTerm(term: FactTerm, label: string, out: PrivacyViolation[]): void {
  if (term.kind === "nodeId") {
    out.push({ kind: "instance_entity_id", reason: `${label} embeds instance-specific nodeId "${term.nodeId}".` });
  } else if (term.kind === "literal" && typeof term.value === "string") {
    scanStringLiteral(term.value, label, out);
  }
}

function scanAtom(atom: FactAtom, label: string, out: PrivacyViolation[]): void {
  if (atom.predicate === "node_attr" || atom.predicate === "attr_changed") {
    const attrArg = atom.args[1];
    if (attrArg?.kind === "literal" && typeof attrArg.value === "string") scanAttr(attrArg.value, label, out);
  }
  atom.args.forEach((arg, idx) => scanTerm(arg, `${label}.args[${String(idx)}]`, out));
}

function scanRecord(record: Readonly<Record<string, FactTerm>> | undefined, label: string, out: PrivacyViolation[]): void {
  if (record === undefined) return;
  for (const key of Object.keys(record).sort(compareCodeUnits)) {
    scanAttr(key, `${label}.${key}`, out);
    const val = record[key];
    if (val !== undefined) scanTerm(val, `${label}.${key}`, out);
  }
}

function scanExpectation(exp: TransitionExpectation, label: string, out: PrivacyViolation[]): void {
  if (exp.kind === "fact") scanAtom(exp.atom, `${label}.atom`, out);
  else if (exp.kind === "node_added" && exp.nodePattern !== undefined) scanAtom(exp.nodePattern, `${label}.nodePattern`, out);
  else if (exp.kind === "node_removed") scanTerm(exp.target, `${label}.target`, out);
  else if (exp.kind === "attr_changed") {
    scanAttr(exp.attribute, `${label}.attribute`, out);
    scanTerm(exp.target, `${label}.target`, out);
    if (exp.expectedValue !== undefined) scanTerm(exp.expectedValue, `${label}.expectedValue`, out);
  } else if (exp.kind === "context_changed") {
    scanAttr(exp.field, `${label}.field`, out);
    if (exp.expectedValue !== undefined) scanTerm(exp.expectedValue, `${label}.expectedValue`, out);
  } else if (exp.kind === "data_returned" && exp.key !== undefined) scanAttr(exp.key, `${label}.key`, out);
}

/** Fail-closed privacy and generalization inspection for any `ConnectionRule`. */
export function detectRulePrivacyViolations(rule: ConnectionRule): PrivacyRejectionDetail | undefined {
  const found: PrivacyViolation[] = [];
  rule.when.forEach((clause, idx) => scanAtom(clause.atom, `when[${String(idx)}]`, found));
  if (rule.kind === "transition") {
    if (rule.do.target !== undefined) scanTerm(rule.do.target, "do.target", found);
    scanRecord(rule.do.params, "do.params", found);
    rule.expect.forEach((exp, idx) => scanExpectation(exp, `expect[${String(idx)}]`, found));
  } else if (rule.kind === "fact") {
    scanAtom(rule.assert, "assert", found);
  } else {
    scanAtom(rule.goal, "goal", found);
    rule.steps.forEach((step, idx) => {
      if (step.kind === "action") {
        if (step.action.target !== undefined) scanTerm(step.action.target, `steps[${String(idx)}].action.target`, found);
        scanRecord(step.action.params, `steps[${String(idx)}].action.params`, found);
      } else {
        scanAtom(step.goal, `steps[${String(idx)}].goal`, found);
        scanRecord(step.bindings, `steps[${String(idx)}].bindings`, found);
      }
    });
    rule.verify.forEach((clause, idx) => scanAtom(clause.atom, `verify[${String(idx)}]`, found));
  }
  if (found.length === 0) return undefined;
  return {
    ruleId: rule.id,
    violations: [...new Set(found.map((entry) => entry.kind))].sort(compareCodeUnits),
    reasons: [...new Set(found.map((entry) => entry.reason))].sort(compareCodeUnits)
  };
}

const isCleanSupportId = (id: string): boolean =>
  !EMAIL_PATTERN.test(id) && !UUID_PATTERN.test(id) && !hasCardLikeDigitRun(id) && !hasPhoneLiteral(id) && !hasOpaqueTokenLiteral(id);

function aggregateMetricsByRule(rules: readonly ConnectionRule[], input: Omit<SleepConsolidationInput, "verifyRegression">): Map<string, RuleMetrics> {
  const episodeByRule = new Map<string, EpisodeRuleStats[]>();
  for (const row of input.episodeStats ?? []) {
    const existing = episodeByRule.get(row.ruleId);
    if (existing !== undefined) existing.push(row);
    else episodeByRule.set(row.ruleId, [row]);
  }
  const map = input.contextByRuleId;
  const out = new Map<string, RuleMetrics>();
  for (const rule of rules) {
    let successes = Math.max(0, rule.provenance.supportCount);
    let failures = Math.max(0, rule.provenance.logicalCounterexampleCount);
    let contradictions = failures;
    let environmentFaults = Math.max(0, rule.provenance.environmentFaultCount);
    let lastSeenAtMs = Math.max(0, rule.provenance.recencyMs, rule.provenance.updatedAtMs ?? 0, input.nowMs ?? 0);
    const contexts = new Set<string>();
    const explicitCtx = map === undefined ? undefined : map instanceof Map ? map.get(rule.id) : Object.hasOwn(map, rule.id) ? (map as Readonly<Record<string, string>>)[rule.id] : undefined;
    if (explicitCtx !== undefined && explicitCtx.length > 0) contexts.add(explicitCtx);
    for (const row of episodeByRule.get(rule.id) ?? []) {
      successes += Math.max(0, row.successes);
      const rowFailures = Math.max(0, row.failures);
      failures += rowFailures;
      contradictions += Math.max(0, row.contradictions ?? rowFailures);
      environmentFaults += Math.max(0, row.environmentFaults ?? 0);
      if (row.lastSeenAtMs !== undefined && row.lastSeenAtMs > lastSeenAtMs) lastSeenAtMs = row.lastSeenAtMs;
      for (const ctx of row.contextKeys ?? []) if (ctx.length > 0) contexts.add(ctx);
    }
    if (contexts.size === 0) contexts.add(rule.id);
    out.set(rule.id, {
      successes, failures, contradictions, environmentFaults,
      reliability: computeBetaBernoulliReliability(successes, failures).posterior,
      contextKeys: [...contexts].sort(compareCodeUnits),
      lastSeenAtMs
    });
  }
  return out;
}

function remapVar(term: FactTerm, varMap: Map<string, string>, targetVar?: string): FactTerm {
  if (term.kind !== "variable") return term;
  let canonical = varMap.get(term.name);
  if (canonical === undefined) {
    canonical = targetVar !== undefined && term.name === targetVar ? "$target" : `$v${String(varMap.size)}`;
    varMap.set(term.name, canonical);
  }
  return term.valueType !== undefined ? { kind: "variable", name: canonical, valueType: term.valueType } : { kind: "variable", name: canonical };
}

const remapAtom = (atom: FactAtom, varMap: Map<string, string>, targetVar?: string): FactAtom => ({
  predicate: atom.predicate,
  args: atom.args.map((arg) => remapVar(arg, varMap, targetVar))
});

const remapRecord = (record: Readonly<Record<string, FactTerm>> | undefined, varMap: Map<string, string>, targetVar?: string): Record<string, FactTerm> | undefined =>
  record === undefined ? undefined : Object.fromEntries(Object.keys(record).sort(compareCodeUnits).map((k) => [k, remapVar(record[k]!, varMap, targetVar)]));

function remapAction(spec: TransitionRule["do"], varMap: Map<string, string>, targetVar?: string): TransitionRule["do"] {
  const target = spec.target !== undefined ? remapVar(spec.target, varMap, targetVar) : undefined;
  const params = remapRecord(spec.params, varMap, targetVar);
  return { action: spec.action, ...(target !== undefined ? { target } : {}), ...(params !== undefined ? { params } : {}) };
}

function remapExpectation(exp: TransitionExpectation, varMap: Map<string, string>, targetVar?: string): TransitionExpectation {
  if (exp.kind === "fact") return { kind: "fact", atom: remapAtom(exp.atom, varMap, targetVar), ...(exp.truth !== undefined ? { truth: exp.truth } : {}) };
  if (exp.kind === "node_added") {
    const nodeVar = exp.nodeVar !== undefined ? remapVar({ kind: "variable", name: exp.nodeVar }, varMap, targetVar) : undefined;
    return { kind: "node_added", ...(nodeVar?.kind === "variable" ? { nodeVar: nodeVar.name } : {}), ...(exp.nodePattern !== undefined ? { nodePattern: remapAtom(exp.nodePattern, varMap, targetVar) } : {}) };
  }
  if (exp.kind === "node_removed") return { kind: "node_removed", target: remapVar(exp.target, varMap, targetVar) };
  if (exp.kind === "attr_changed") {
    return { kind: "attr_changed", target: remapVar(exp.target, varMap, targetVar), attribute: exp.attribute, ...(exp.expectedValue !== undefined ? { expectedValue: remapVar(exp.expectedValue, varMap, targetVar) } : {}) };
  }
  if (exp.kind === "context_changed") {
    return { kind: "context_changed", field: exp.field, ...(exp.expectedValue !== undefined ? { expectedValue: remapVar(exp.expectedValue, varMap, targetVar) } : {}) };
  }
  const valueVar = exp.valueVar !== undefined ? remapVar({ kind: "variable", name: exp.valueVar }, varMap, targetVar) : undefined;
  return { kind: "data_returned", ...(exp.key !== undefined ? { key: exp.key } : {}), ...(valueVar?.kind === "variable" ? { valueVar: valueVar.name } : {}) };
}

function normalizeRuleForClustering(rule: ConnectionRule, metrics: RuleMetrics): { readonly groupKey: string; readonly entry: ClusterEntry } {
  const varMap = new Map<string, string>();
  let targetVar: string | undefined;
  let canonicalPayload: unknown;
  if (rule.kind === "transition") {
    if (rule.do.target?.kind === "variable") {
      targetVar = rule.do.target.name;
      varMap.set(targetVar, "$target");
    }
    const expect = rule.expect.map((exp) => remapExpectation(exp, varMap, targetVar)).sort((a, b) => compareCodeUnits(serializeCanonicalJson(a), serializeCanonicalJson(b)));
    canonicalPayload = { do: remapAction(rule.do, varMap, targetVar), expect };
  } else if (rule.kind === "fact") {
    canonicalPayload = { assert: remapAtom(rule.assert, varMap), assertTruth: rule.assertTruth ?? "true" };
  } else {
    const steps = rule.steps.map((step) => {
      if (step.kind === "action") return { kind: "action" as const, action: remapAction(step.action, varMap) };
      const bindings = remapRecord(step.bindings, varMap);
      return { kind: "subgoal" as const, goal: remapAtom(step.goal, varMap), ...(bindings !== undefined ? { bindings } : {}) };
    });
    const verify = rule.verify.map((c) => ({ atom: remapAtom(c.atom, varMap), expectedTruth: c.expectedTruth ?? "true" })).sort((a, b) => compareCodeUnits(relationalClauseKey(a), relationalClauseKey(b)));
    canonicalPayload = { goal: remapAtom(rule.goal, varMap), steps, verify };
  }
  const whenByKey = new Map<string, ConditionClause>();
  for (const clause of rule.when) {
    const normalized: ConditionClause = { atom: remapAtom(clause.atom, varMap, targetVar), expectedTruth: clause.expectedTruth ?? "true" };
    const key = relationalClauseKey(normalized);
    if (!whenByKey.has(key)) whenByKey.set(key, normalized);
  }
  const canonicalWhen = [...whenByKey.entries()].sort((a, b) => compareCodeUnits(a[0], b[0])).map(([, c]) => c);
  return {
    groupKey: serializeCanonicalJson({ layer: rule.layer, kind: rule.kind, payload: canonicalPayload }),
    entry: { rule, metrics, canonicalWhen, canonicalWhenByKey: whenByKey, canonicalPayload }
  };
}

function collectVars(clauses: readonly ConditionClause[]): Set<string> {
  const vars = new Set<string>();
  for (const clause of clauses) for (const arg of clause.atom.args) if (arg.kind === "variable") vars.add(arg.name);
  return vars;
}

function collectHeadVars(entry: ClusterEntry): Set<string> {
  const vars = new Set<string>();
  const add = (term: FactTerm | undefined): void => {
    if (term?.kind === "variable") vars.add(term.name);
  };
  if (entry.rule.kind === "transition") {
    const payload = entry.canonicalPayload as { readonly do: TransitionRule["do"]; readonly expect: readonly TransitionExpectation[] };
    add(payload.do.target);
    if (payload.do.params !== undefined) Object.values(payload.do.params).forEach(add);
    for (const exp of payload.expect) {
      if (exp.kind === "fact") exp.atom.args.forEach(add);
      else if (exp.kind === "node_removed") add(exp.target);
      else if (exp.kind === "attr_changed") {
        add(exp.target);
        add(exp.expectedValue);
      } else if (exp.kind === "context_changed") add(exp.expectedValue);
    }
  } else if (entry.rule.kind === "fact") {
    (entry.canonicalPayload as { readonly assert: FactAtom }).assert.args.forEach(add);
  }
  return vars;
}

function buildGraduatedRule(
  first: ClusterEntry, ordered: readonly ClusterEntry[], commonWhen: readonly ConditionClause[],
  targetLayer: KnowledgeLayer, stage: GraduationStage, id: string,
  provenance: ConnectionRule["provenance"], evidenceGrade: ConnectionRule["evidenceGrade"],
  sourceRuleIds: readonly string[], contextCount: number
): ConnectionRule {
  const label = first.rule.kind === "transition" ? first.rule.do.action : first.rule.kind === "fact" ? first.rule.assert.predicate : first.rule.goal.predicate;
  const header = {
    id, name: `Consolidated ${label} (${stage})`,
    description: `Consolidated from ${String(sourceRuleIds.length)} rules across ${String(contextCount)} distinct contexts.`,
    layer: targetLayer, evidenceGrade, provenance, when: [...commonWhen], enabled: true
  };
  if (first.rule.kind === "transition") {
    const payload = first.canonicalPayload as { readonly do: TransitionRule["do"]; readonly expect: readonly TransitionExpectation[] };
    let safety: ActionSafetyLevel = "read_only";
    for (const entry of ordered) if (entry.rule.kind === "transition" && SAFETY_RANK[entry.rule.safety] > SAFETY_RANK[safety]) safety = entry.rule.safety;
    return connectionRuleSchema.parse({ ...header, kind: "transition", do: payload.do, expect: [...payload.expect], safety });
  }
  if (first.rule.kind === "fact") {
    const payload = first.canonicalPayload as { readonly assert: FactRule["assert"]; readonly assertTruth: NonNullable<FactRule["assertTruth"]> };
    const stratum = ordered.reduce((acc, entry) => (entry.rule.kind === "fact" ? Math.max(acc, entry.rule.stratum) : acc), 0);
    return connectionRuleSchema.parse({ ...header, kind: "fact", stratum, assert: payload.assert, assertTruth: payload.assertTruth });
  }
  const payload = first.canonicalPayload as { readonly goal: MethodRule["goal"]; readonly steps: MethodRule["steps"]; readonly verify: MethodRule["verify"] };
  const obsIds = new Set<string>();
  for (const entry of ordered) if (entry.rule.kind === "method") for (const obsId of entry.rule.lineage.derivedFromObservationIds) if (isCleanSupportId(obsId)) obsIds.add(obsId);
  return connectionRuleSchema.parse({
    ...header, kind: "method", goal: payload.goal, steps: [...payload.steps], verify: [...payload.verify],
    lineage: { derivedFromRules: [...sourceRuleIds], derivedFromObservationIds: [...obsIds].sort(compareCodeUnits), createdAtMs: provenance.recencyMs }
  });
}

function buildCandidateMerge(
  groupKey: string, entries: readonly ClusterEntry[],
  options: { readonly minDistinctContexts: number; readonly minRetainedClauses: number; readonly graduationMinReliability: number; readonly allowL1GlobalPromotion: boolean; readonly idPrefix: string; readonly hasVerifier: boolean }
): { readonly merge?: CandidateMerge; readonly skippedNonDiscriminative?: boolean } {
  const ordered = [...entries].sort((a, b) => compareCodeUnits(a.rule.id, b.rule.id));
  const first = ordered[0];
  if (first === undefined || ordered.length < 2) return {};
  const target =
    first.rule.layer === "l2_5_workspace"
      ? { stage: "l2_5_to_l2" as const, targetLayer: "l2_environment" as const, targetTier: "l2" as const }
      : first.rule.layer === "l2_environment"
        ? { stage: "l2_to_l1_5" as const, targetLayer: (options.allowL1GlobalPromotion ? "l1_global" : "l2_environment") as KnowledgeLayer, targetTier: "l1_5" as const }
        : undefined;
  if (target === undefined) return {};
  const contextSet = new Set<string>();
  for (const entry of ordered) for (const ctx of entry.metrics.contextKeys) contextSet.add(ctx);
  if (contextSet.size < options.minDistinctContexts) return {};

  const commonWhen = [...first.canonicalWhenByKey.keys()]
    .filter((key) => ordered.every((entry) => entry.canonicalWhenByKey.has(key)))
    .sort(compareCodeUnits)
    .map((key) => first.canonicalWhenByKey.get(key))
    .filter((clause): clause is ConditionClause => clause !== undefined);
  if (commonWhen.length < Math.max(1, options.minRetainedClauses)) return { skippedNonDiscriminative: true };
  if (first.rule.kind === "transition" && first.rule.do.target !== undefined && !commonWhen.some((c) => c.atom.predicate !== "offers_action")) {
    return { skippedNonDiscriminative: true };
  }
  const boundVars = collectVars(commonWhen);
  for (const name of collectHeadVars(first)) {
    if (ordered.every((entry) => collectVars(entry.canonicalWhen).has(name)) && !boundVars.has(name)) return { skippedNonDiscriminative: true };
  }

  let mergedSuccesses = 0;
  let mergedFailures = 0;
  let mergedEnvFaults = 0;
  let latestMs = 0;
  let linguisticSum = 0;
  const supportIds = new Set<string>();
  const counterexampleIds = new Set<string>();
  const unionClauses = new Set<string>();
  for (const entry of ordered) {
    mergedSuccesses += entry.metrics.successes;
    mergedFailures += entry.metrics.failures;
    mergedEnvFaults += entry.metrics.environmentFaults;
    latestMs = Math.max(latestMs, entry.metrics.lastSeenAtMs);
    linguisticSum += entry.rule.provenance.linguisticMatchStrength;
    for (const id of entry.rule.provenance.supportIds) if (isCleanSupportId(id)) supportIds.add(id);
    for (const id of entry.rule.provenance.logicalCounterexampleIds) if (isCleanSupportId(id)) counterexampleIds.add(id);
    for (const key of entry.canonicalWhenByKey.keys()) unionClauses.add(key);
  }
  const mergedReliability = computeBetaBernoulliReliability(mergedSuccesses, mergedFailures).posterior;
  if (mergedReliability < options.graduationMinReliability) return {};

  const sourceRuleIds = ordered.map((entry) => entry.rule.id);
  const digest = environmentNodeKeyDigest([target.stage, first.rule.kind, groupKey, ...sourceRuleIds]).slice(0, DIGEST_SLICE_LENGTH);
  const label = first.rule.kind === "transition" ? first.rule.do.action : first.rule.kind === "fact" ? first.rule.assert.predicate : first.rule.goal.predicate;
  const provenance: ConnectionRule["provenance"] = {
    supportCount: mergedSuccesses, distinctContextCount: contextSet.size,
    logicalCounterexampleCount: mergedFailures, environmentFaultCount: mergedEnvFaults,
    specificity: commonWhen.length, recencyMs: latestMs,
    linguisticMatchStrength: Math.min(1, Math.max(0, roundScore(linguisticSum / ordered.length))),
    supportIds: [...supportIds].sort(compareCodeUnits),
    logicalCounterexampleIds: [...counterexampleIds].sort(compareCodeUnits),
    source: `learning.sleep_consolidator:${target.stage}`, updatedAtMs: latestMs
  };
  const candidateRule = buildGraduatedRule(
    first, ordered, commonWhen, target.targetLayer, target.stage,
    `${options.idPrefix}.${target.targetTier}.${label}.${digest}`, provenance,
    options.hasVerifier ? "promoted" : "validated", sourceRuleIds, contextSet.size
  );
  if (detectRulePrivacyViolations(candidateRule) !== undefined) return { skippedNonDiscriminative: true };
  return {
    merge: {
      sourceRules: ordered.map((entry) => entry.rule),
      candidateRule,
      group: {
        groupId: `sleep_group.${target.targetTier}.${digest}`, graduationStage: target.stage,
        sourceLayer: first.rule.layer, targetLayer: target.targetLayer, targetTier: target.targetTier,
        sourceRuleIds, graduatedRuleId: candidateRule.id, distinctContextCount: contextSet.size,
        contextKeys: [...contextSet].sort(compareCodeUnits), commonClauseCount: commonWhen.length,
        droppedClauseCount: Math.max(0, unionClauses.size - commonWhen.length),
        mergedSuccesses, mergedFailures, mergedReliability
      }
    }
  };
}

function prepareConsolidation(input: Omit<SleepConsolidationInput, "verifyRegression">, hasVerifier: boolean): PreparedConsolidation {
  if ((input.traceBundles?.length ?? 0) > 0 && !hasVerifier) {
    throw new Error("sleep_consolidator.missing_verifier: traceBundles were supplied without a verifyRegression callback.");
  }
  const minReliability = input.minReliability ?? DEFAULT_MIN_RELIABILITY;
  const graduationMinReliability = input.graduationMinReliability ?? Math.max(minReliability, DEFAULT_GRADUATION_MIN_RELIABILITY);
  const maxContradictions = input.maxContradictions ?? DEFAULT_MAX_CONTRADICTIONS;
  const minDistinctContexts = Math.max(2, Math.floor(input.minDistinctContexts ?? DEFAULT_MIN_DISTINCT_CONTEXTS));
  const minRetainedClauses = Math.max(1, Math.floor(input.minRetainedClauses ?? DEFAULT_MIN_RETAINED_CLAUSES));
  const sortedRules = [...input.rules].sort((a, b) => compareCodeUnits(a.id, b.id));
  const metricsByRule = aggregateMetricsByRule(sortedRules, input);

  const prunedRuleIds: string[] = [];
  const privacyRejectedRuleIds: string[] = [];
  const privacyRejectionDetails: PrivacyRejectionDetail[] = [];
  const ungroupedRetained: ConnectionRule[] = [];
  const clusters = new Map<string, ClusterEntry[]>();
  for (const rule of sortedRules) {
    const metrics = metricsByRule.get(rule.id)!;
    if (rule.evidenceGrade === "refuted" || metrics.reliability < minReliability || metrics.contradictions > maxContradictions) {
      prunedRuleIds.push(rule.id);
      continue;
    }
    const privacy = detectRulePrivacyViolations(rule);
    if (privacy !== undefined) {
      privacyRejectedRuleIds.push(rule.id);
      privacyRejectionDetails.push(privacy);
      continue;
    }
    if (rule.enabled === false || (rule.layer !== "l2_5_workspace" && rule.layer !== "l2_environment")) {
      ungroupedRetained.push(rule);
      continue;
    }
    const { groupKey, entry } = normalizeRuleForClustering(rule, metrics);
    const bucket = clusters.get(groupKey);
    if (bucket !== undefined) bucket.push(entry);
    else clusters.set(groupKey, [entry]);
  }

  const candidateMerges: CandidateMerge[] = [];
  let skippedNonDiscriminativeCount = 0;
  for (const groupKey of [...clusters.keys()].sort(compareCodeUnits)) {
    const entries = clusters.get(groupKey)!;
    const built = buildCandidateMerge(groupKey, entries, {
      minDistinctContexts, minRetainedClauses, graduationMinReliability,
      allowL1GlobalPromotion: input.allowL1GlobalPromotion === true,
      idPrefix: input.idPrefix ?? "consolidated", hasVerifier
    });
    if (built.merge !== undefined) candidateMerges.push(built.merge);
    else {
      if (built.skippedNonDiscriminative === true) skippedNonDiscriminativeCount += 1;
      for (const entry of entries) ungroupedRetained.push(entry.rule);
    }
  }
  candidateMerges.sort((a, b) => compareCodeUnits(a.group.groupId, b.group.groupId));
  return {
    inputRuleCount: sortedRules.length,
    prunedRuleIds: prunedRuleIds.sort(compareCodeUnits),
    privacyRejectedRuleIds: privacyRejectedRuleIds.sort(compareCodeUnits),
    privacyRejectionDetails: privacyRejectionDetails.sort((a, b) => compareCodeUnits(a.ruleId, b.ruleId)),
    ungroupedRetained, candidateMerges, skippedNonDiscriminativeCount, traceBundles: input.traceBundles ?? []
  };
}

function buildCheckPayload(prepared: PreparedConsolidation, retained: readonly ConnectionRule[], graduated: readonly ConnectionRule[], index: number): SleepRegressionCheckInput {
  const merge = prepared.candidateMerges[index]!;
  const shared = [...retained, ...graduated, ...prepared.candidateMerges.slice(index + 1).flatMap((entry) => entry.sourceRules)];
  return {
    groupId: merge.group.groupId, candidateRule: merge.candidateRule, sourceRules: merge.sourceRules,
    baselineRules: [...shared, ...merge.sourceRules].sort((a, b) => compareCodeUnits(a.id, b.id)),
    proposedRules: [...shared, merge.candidateRule].sort((a, b) => compareCodeUnits(a.id, b.id)),
    traceBundles: prepared.traceBundles
  };
}

function applyMergeDecision(
  merge: CandidateMerge, check: SleepRegressionCheckResult | undefined,
  retained: ConnectionRule[], graduated: ConnectionRule[],
  mergedGroups: MergedRuleGroup[], rolledBackMerges: RolledBackMergeRecord[]
): void {
  if (check !== undefined && !(check.ok === true && (check.regressedTraceIds?.length ?? 0) === 0)) {
    const regressedTraceIds = [...new Set(check.regressedTraceIds ?? [])].sort(compareCodeUnits);
    rolledBackMerges.push({
      groupId: merge.group.groupId, graduationStage: merge.group.graduationStage,
      candidateRuleId: merge.candidateRule.id, sourceRuleIds: merge.group.sourceRuleIds, regressedTraceIds,
      reason: check.reason ?? `Zero-regression verifier rejected merge (${String(regressedTraceIds.length)} regressed trace(s)).`
    });
    retained.push(...merge.sourceRules);
    return;
  }
  graduated.push(merge.candidateRule);
  mergedGroups.push(merge.group);
}

function finalizeReport(
  prepared: PreparedConsolidation, retained: readonly ConnectionRule[], graduated: readonly ConnectionRule[],
  mergedGroups: readonly MergedRuleGroup[], rolledBackMerges: readonly RolledBackMergeRecord[], replayChecksExecuted: number
): SleepConsolidationReport {
  const retainedRules = [...retained].sort((a, b) => compareCodeUnits(a.id, b.id));
  const graduatedRules = [...graduated].sort((a, b) => compareCodeUnits(a.id, b.id));
  const sortedGroups = [...mergedGroups].sort((a, b) => compareCodeUnits(a.groupId, b.groupId));
  const sortedRollbacks = [...rolledBackMerges].sort((a, b) => compareCodeUnits(a.groupId, b.groupId));
  return {
    retainedRules, graduatedRules, prunedRuleIds: prepared.prunedRuleIds,
    privacyRejectedRuleIds: prepared.privacyRejectedRuleIds,
    privacyRejectionDetails: prepared.privacyRejectionDetails,
    mergedGroups: sortedGroups, rolledBackMerges: sortedRollbacks,
    stats: {
      inputRuleCount: prepared.inputRuleCount, retainedRuleCount: retainedRules.length,
      graduatedRuleCount: graduatedRules.length, prunedRuleCount: prepared.prunedRuleIds.length,
      privacyRejectedRuleCount: prepared.privacyRejectedRuleIds.length,
      mergedGroupCount: sortedGroups.length, rolledBackMergeCount: sortedRollbacks.length,
      skippedNonDiscriminativeCount: prepared.skippedNonDiscriminativeCount,
      compressionRatio: prepared.inputRuleCount > 0 ? roundScore((retainedRules.length + graduatedRules.length) / prepared.inputRuleCount) : 1,
      replayChecksExecuted
    }
  };
}

/**
 * Pure deterministic offline sleep-phase rule consolidator (`L2.5 -> L2`, `L2 -> L1.5`).
 * Prunes low-reliability/contradicted rules, enforces fail-closed privacy & generalization
 * scrubbing, anti-unifies near-duplicate clusters across distinct contexts, and rolls back
 * any candidate merge that fails the optional zero-regression replay verifier.
 */
export function consolidateRulesOffline(input: SleepConsolidationInput): SleepConsolidationReport {
  const prepared = prepareConsolidation(input, input.verifyRegression !== undefined);
  const retained: ConnectionRule[] = [...prepared.ungroupedRetained];
  const graduated: ConnectionRule[] = [];
  const mergedGroups: MergedRuleGroup[] = [];
  const rolledBackMerges: RolledBackMergeRecord[] = [];
  let replayChecksExecuted = 0;
  for (let i = 0; i < prepared.candidateMerges.length; i += 1) {
    const merge = prepared.candidateMerges[i]!;
    const check = input.verifyRegression?.(buildCheckPayload(prepared, retained, graduated, i));
    if (check !== undefined) replayChecksExecuted += 1;
    applyMergeDecision(merge, check, retained, graduated, mergedGroups, rolledBackMerges);
  }
  return finalizeReport(prepared, retained, graduated, mergedGroups, rolledBackMerges, replayChecksExecuted);
}

/** Async counterpart supporting async zero-regression replay verification (e.g., `replayOfflineTraceSuite`). */
export async function consolidateRulesOfflineAsync(input: AsyncSleepConsolidationInput): Promise<SleepConsolidationReport> {
  const prepared = prepareConsolidation(input, input.verifyRegression !== undefined);
  const retained: ConnectionRule[] = [...prepared.ungroupedRetained];
  const graduated: ConnectionRule[] = [];
  const mergedGroups: MergedRuleGroup[] = [];
  const rolledBackMerges: RolledBackMergeRecord[] = [];
  let replayChecksExecuted = 0;
  for (let i = 0; i < prepared.candidateMerges.length; i += 1) {
    const merge = prepared.candidateMerges[i]!;
    const check = input.verifyRegression !== undefined ? await input.verifyRegression(buildCheckPayload(prepared, retained, graduated, i)) : undefined;
    if (check !== undefined) replayChecksExecuted += 1;
    applyMergeDecision(merge, check, retained, graduated, mergedGroups, rolledBackMerges);
  }
  return finalizeReport(prepared, retained, graduated, mergedGroups, rolledBackMerges, replayChecksExecuted);
}
