import type {
  FactTerm, GoalConstraint, GoalConstraintOperator, GoalFilterValueKind,
  GoalSelection, KnowledgeFact, KnowledgeLayer, TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { analyzeText, extractTypedValues, lemmatizeToken, parseFormattedNumber } from "../grounding/index.ts";
import { substituteTerm, type Bindings, type DerivedFact, type InferenceState } from "../inference/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";

export const FIELD_PROJECTION_PREDICATE = "field_projection";
export const FIELD_ALIAS_PREDICATE = "field_alias";

export const FIELD_PROJECTION_MODES = [
  "truth", "truth_or_phrase", "number", "string", "boolean", "literal"
] as const;

export type FieldProjectionMode = (typeof FIELD_PROJECTION_MODES)[number];

/** Declarative mapping from a constraint/selection field name to a derived predicate projection. */
export type FieldProjectionSpec = {
  readonly fieldName: string;
  readonly derivedPredicate: string;
  readonly argIndex: number;
  readonly mode: FieldProjectionMode;
};

/** Symmetric equivalence map built from declarative `field_alias(canonical, alias)` facts. */
export type FieldAliasIndex = {
  readonly canonicalByKey: ReadonlyMap<string, string>;
  readonly membersByCanonical: ReadonlyMap<string, readonly string[]>;
};

/** Source providing `field_alias` facts (full InferenceState or a CompiledKnowledgeBase). */
export type FieldAliasSource =
  | InferenceState
  | {
      readonly kb: CompiledKnowledgeBase;
      readonly derivedFactsByPredicate?: ReadonlyMap<string, readonly DerivedFact[]> | undefined;
      readonly extraFacts?: readonly KnowledgeFact[] | undefined;
    };

/** Predicate metadata needed to compare one actual value against an expected value. */
export type GoalPredicateSpec = {
  readonly operator: GoalConstraintOperator;
  readonly unit?: string | undefined;
  readonly valueKind?: GoalFilterValueKind | undefined;
};

/** Default L1 projections preserved when no declarative `field_projection` overrides the field. */
export const DEFAULT_FIELD_PROJECTIONS: ReadonlyMap<string, FieldProjectionSpec> = new Map([
  ["available", { fieldName: "available", derivedPredicate: "item_available", argIndex: 0, mode: "truth_or_phrase" }],
  ["price", { fieldName: "price", derivedPredicate: "container_price", argIndex: 1, mode: "number" }],
  ["rating", { fieldName: "rating", derivedPredicate: "container_rating", argIndex: 1, mode: "number" }],
  ["item", { fieldName: "item", derivedPredicate: "item_label", argIndex: 1, mode: "string" }]
]);

const FIELD_PROJECTION_MODE_SET = new Set<string>(FIELD_PROJECTION_MODES);
const LAYER_PRECEDENCE: Readonly<Record<KnowledgeLayer, number>> = {
  l3_task: 4,
  l2_5_workspace: 3,
  l2_environment: 2,
  l1_global: 1
};

const CAMEL_SPLIT_RE = /([a-z0-9])([A-Z])/g;
const ACRONYM_SPLIT_RE = /([A-Z]+)([A-Z][a-z])/g;
const NON_ALNUM_RE = /[^a-z0-9]+/g;
const EDGE_UNDERSCORES_RE = /^_+|_+$/g;
const PLAIN_NUMBER_RE = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?$/;
const BARE_YEAR_RE = /^(\d{4})$/;
const DURATION_HINT_RE = /(?::|\b(?:weeks?|wks?|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\b|\d\s*[wdhms](?![a-z]))/i;
const TRAILING_PAREN_RE = /\s*\([^)]*\)\s*$/;
const CONCEPT_CLAUSE_SPLIT_RE = /(?:[!?\n;]+|(?<!\d)\.(?!\d))+/;
const CONCEPT_RETRACT_STOP_WORDS: ReadonlySet<string> = new Set([
  "on", "in", "at", "to", "from", "into", "onto", "for", "with", "by",
  "under", "over", "through", "across", "near", "within", "about", "of",
  "the", "a", "an", "that", "which", "who", "this", "these", "those",
  "is", "are", "was", "were", "be", "been", "being", "has", "have", "had", "as", "and", "or"
]);
const COUNTERFACTUAL_FAMILY_WORDS: readonly string[] = [
  "not", "never", "no", "without", "cannot", "unable", "scrubbed", "planned", "proposed", "intended", "scheduled",
  "abort aborted aborting aborts",
  "cancel canceled cancelled canceling cancelling cancels",
  "fail failed failing fails failure failures",
  "unsuccessful unsuccessfully",
  "incomplete uncompleted",
  "rehearsal rehearsals rehearse rehearsed rehearsing",
  "practice practiced practicing",
  "simulate simulated simulating simulation simulations",
  "mock mocked mocking mocks",
  "attempt attempted attempting attempts"
];
const COUNTERFACTUAL_TOKEN_FAMILY: ReadonlyMap<string, string> = new Map(
  COUNTERFACTUAL_FAMILY_WORDS.flatMap((group) => {
    const words = group.split(" ");
    return words.map((word): readonly [string, string] => [word, words[0]!]);
  })
);
const COUNTERFACTUAL_PHRASES: readonly { readonly family: string; readonly tokens: readonly string[] }[] = [
  { family: "dry_run", tokens: ["dry", "run"] },
  { family: "dry_run", tokens: ["dry", "runs"] }
];

/** Clause-level analysis output marking negated, aborted, rehearsal, or irrealis clauses. */
export type ClassifiedConceptClause = {
  readonly normalized: string;
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
  readonly counterfactual: boolean;
};

function containsTokenSequence(tokens: readonly string[], sequence: readonly string[]): boolean {
  if (sequence.length === 0 || sequence.length > tokens.length) return false;
  for (let start = 0; start <= tokens.length - sequence.length; start += 1) {
    if (sequence.every((tok, offset) => tokens[start + offset] === tok)) return true;
  }
  return false;
}

function collectAllowedCounterfactualFamilies(expectedTokens: readonly string[]): ReadonlySet<string> {
  const allowed = new Set<string>();
  for (const token of expectedTokens) {
    const family = COUNTERFACTUAL_TOKEN_FAMILY.get(token);
    if (family !== undefined) allowed.add(family);
  }
  for (const phrase of COUNTERFACTUAL_PHRASES) {
    if (containsTokenSequence(expectedTokens, phrase.tokens)) allowed.add(phrase.family);
  }
  return allowed;
}

function clauseHasCounterfactualCue(
  clauseTokens: readonly string[],
  allowedFamilies: ReadonlySet<string>
): boolean {
  for (const token of clauseTokens) {
    const family = COUNTERFACTUAL_TOKEN_FAMILY.get(token);
    if (family !== undefined && !allowedFamilies.has(family)) return true;
  }
  return COUNTERFACTUAL_PHRASES.some(
    (phrase) => !allowedFamilies.has(phrase.family) && containsTokenSequence(clauseTokens, phrase.tokens)
  );
}

/** Splits candidate text into clauses and flags negated, aborted, rehearsal, or irrealis clauses. */
export function classifyConceptClauses(
  text: string,
  expectedTokens: readonly string[]
): readonly ClassifiedConceptClause[] {
  const allowed = collectAllowedCounterfactualFamilies(expectedTokens);
  const out: ClassifiedConceptClause[] = [];
  for (const rawClause of text.split(CONCEPT_CLAUSE_SPLIT_RE)) {
    const analyzed = analyzeText(rawClause);
    if (analyzed.tokens.length === 0) continue;
    out.push({
      normalized: analyzed.normalized,
      tokens: analyzed.tokens,
      lemmas: analyzed.lemmas,
      counterfactual: clauseHasCounterfactualCue(analyzed.tokens, allowed)
    });
  }
  return out;
}

type ProjectionCandidateFact = {
  readonly args: readonly FactTerm[];
  readonly truth: TruthValue;
};

type ParsedDateComparable =
  | { readonly kind: "epoch"; readonly value: number }
  | { readonly kind: "relative"; readonly value: number }
  | { readonly kind: "yearless"; readonly value: string };

/** Normalizes camelCase, PascalCase, spaces, dashes, and underscores into lowercase snake_case. */
export function normalizeFieldKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(CAMEL_SPLIT_RE, "$1_$2")
    .replace(ACRONYM_SPLIT_RE, "$1_$2")
    .toLowerCase()
    .replace(NON_ALNUM_RE, "_")
    .replace(EDGE_UNDERSCORES_RE, "");
}

function stripParentheticalKey(name: string): string {
  const stripped = name.replace(TRAILING_PAREN_RE, "").trim();
  return normalizeFieldKey(stripped);
}

/**
 * Builds a deterministic bidirectional equivalence index from `field_alias(canonical, alias)`
 * facts across derived facts, extra facts, and KB facts (`L3 > L2.5 > L2 > L1`).
 */
export function buildFieldAliasIndex(source?: FieldAliasSource): FieldAliasIndex {
  const canonicalByKey = new Map<string, string>();
  const adjacency = new Map<string, Set<string>>();
  const preferredCanonicalOrder: string[] = [];

  if (source !== undefined) {
    const connect = (a: string, b: string): void => {
      const set = adjacency.get(a) ?? new Set<string>();
      set.add(b);
      adjacency.set(a, set);
    };
    const considerArgs = (args: readonly FactTerm[], truth: TruthValue | undefined): void => {
      if ((truth !== undefined && truth !== "true") || args.length < 2) return;
      const [canonicalArg, aliasArg] = args;
      if (canonicalArg?.kind !== "literal" || typeof canonicalArg.value !== "string") return;
      if (aliasArg?.kind !== "literal" || typeof aliasArg.value !== "string") return;
      const canonical = normalizeFieldKey(canonicalArg.value);
      const alias = normalizeFieldKey(aliasArg.value);
      if (canonical.length === 0 || alias.length === 0) return;
      if (!preferredCanonicalOrder.includes(canonical)) preferredCanonicalOrder.push(canonical);
      connect(canonical, alias);
      connect(alias, canonical);
    };
    for (const derived of source.derivedFactsByPredicate?.get(FIELD_ALIAS_PREDICATE) ?? []) {
      considerArgs(derived.args, derived.truth);
    }
    for (const extra of source.extraFacts ?? []) {
      if (extra.predicate === FIELD_ALIAS_PREDICATE) considerArgs(extra.args, extra.truth);
    }
    const kbAliases = source.kb.factsByPredicate.get(FIELD_ALIAS_PREDICATE) ?? [];
    for (const fact of [...kbAliases].sort((a, b) => LAYER_PRECEDENCE[b.layer] - LAYER_PRECEDENCE[a.layer])) {
      considerArgs(fact.args, fact.truth);
    }
  }

  const membersByCanonical = new Map<string, readonly string[]>();
  const visited = new Set<string>();
  for (const seed of [...preferredCanonicalOrder, ...[...adjacency.keys()].sort(compareCodeUnits)]) {
    if (visited.has(seed)) continue;
    const queue = [seed];
    const component = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined || visited.has(current)) continue;
      visited.add(current);
      component.add(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        if (!visited.has(neighbor)) queue.push(neighbor);
      }
    }
    const orderedMembers = [...component].sort((a, b) =>
      a === seed ? -1 : b === seed ? 1 : compareCodeUnits(a, b)
    );
    membersByCanonical.set(seed, orderedMembers);
    for (const member of orderedMembers) canonicalByKey.set(member, seed);
  }
  return { canonicalByKey, membersByCanonical };
}

/** Returns normalized equivalent keys for `field` (self first, then canonical and aliases). */
export function getEquivalentFieldKeys(
  field: string,
  aliasIndex?: FieldAliasIndex
): readonly string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const push = (candidate: string): void => {
    if (candidate.length === 0 || seen.has(candidate)) return;
    seen.add(candidate);
    keys.push(candidate);
  };

  const normalized = normalizeFieldKey(field);
  const stripped = stripParentheticalKey(field);
  push(normalized);
  if (stripped !== normalized) push(stripped);

  const pushLemmatized = (candidate: string): void => {
    if (candidate.length === 0) return;
    const parts = candidate.split("_");
    const last = parts[parts.length - 1];
    if (last === undefined || last.length === 0) return;
    const lemma = lemmatizeToken(last);
    if (lemma !== last) {
      parts[parts.length - 1] = lemma;
      push(parts.join("_"));
    }
  };

  if (aliasIndex !== undefined) {
    for (const seed of [normalized, stripped]) {
      if (seed.length === 0) continue;
      const canonical = aliasIndex.canonicalByKey.get(seed);
      if (canonical === undefined) continue;
      push(canonical);
      for (const member of aliasIndex.membersByCanonical.get(canonical) ?? []) {
        push(member);
      }
    }
  }
  for (const existing of [...keys]) pushLemmatized(existing);
  if (aliasIndex !== undefined) {
    for (const candidate of [...keys]) {
      const canonical = aliasIndex.canonicalByKey.get(candidate);
      if (canonical === undefined) continue;
      push(canonical);
      for (const member of aliasIndex.membersByCanonical.get(canonical) ?? []) {
        push(member);
        pushLemmatized(member);
      }
    }
  }

  return keys;
}

function parseFieldProjectionArgs(args: readonly FactTerm[]): FieldProjectionSpec | undefined {
  if (args.length < 4) return undefined;
  const [fieldArg, predicateArg, argIndexArg, modeArg] = args;
  if (fieldArg?.kind !== "literal" || typeof fieldArg.value !== "string" || fieldArg.value.length === 0) return undefined;
  if (predicateArg?.kind !== "literal" || typeof predicateArg.value !== "string" || predicateArg.value.length === 0) return undefined;
  if (argIndexArg?.kind !== "literal" || typeof argIndexArg.value !== "number" || !Number.isInteger(argIndexArg.value) || argIndexArg.value < 0) return undefined;
  if (modeArg?.kind !== "literal" || typeof modeArg.value !== "string" || !FIELD_PROJECTION_MODE_SET.has(modeArg.value)) return undefined;
  return {
    fieldName: fieldArg.value,
    derivedPredicate: predicateArg.value,
    argIndex: argIndexArg.value,
    mode: modeArg.value as FieldProjectionMode
  };
}

/**
 * Resolves declarative `field_projection(fieldName, derivedPredicate, argIndex, mode)` rules
 * from derived facts, extra facts, and KB facts (in `L3 > L2.5 > L2 > L1` order), falling back
 * to `DEFAULT_FIELD_PROJECTIONS` when no declarative projection is defined for `field`.
 */
export function resolveFieldProjections(
  field: string,
  inferenceState: InferenceState
): readonly FieldProjectionSpec[] {
  const declarative: FieldProjectionSpec[] = [];
  const seenKeys = new Set<string>();

  const pushIfMatches = (args: readonly FactTerm[], truth: TruthValue | undefined) => {
    if (truth !== undefined && truth !== "true") return;
    const spec = parseFieldProjectionArgs(args);
    if (spec === undefined || spec.fieldName !== field) return;
    const key = `${spec.derivedPredicate}\u0000${spec.argIndex}\u0000${spec.mode}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    declarative.push(spec);
  };

  for (const derived of inferenceState.derivedFactsByPredicate.get(FIELD_PROJECTION_PREDICATE) ?? []) {
    pushIfMatches(derived.args, derived.truth);
  }
  for (const extra of inferenceState.extraFacts) {
    if (extra.predicate === FIELD_PROJECTION_PREDICATE) pushIfMatches(extra.args, extra.truth);
  }
  const kbProjections = inferenceState.kb.factsByPredicate.get(FIELD_PROJECTION_PREDICATE) ?? [];
  if (kbProjections.length > 0) {
    const ordered = [...kbProjections].sort((a, b) => LAYER_PRECEDENCE[b.layer] - LAYER_PRECEDENCE[a.layer]);
    for (const fact of ordered) pushIfMatches(fact.args, fact.truth);
  }
  if (declarative.length > 0) return declarative;
  const fallback = DEFAULT_FIELD_PROJECTIONS.get(field);
  return fallback === undefined ? [] : [fallback];
}

function collectPredicateFacts(
  predicate: string,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): readonly ProjectionCandidateFact[] {
  const derived = inferenceState.derivedFactsByPredicate.get(predicate) ?? [];
  const extras = inferenceState.extraFacts.filter((fact) => fact.predicate === predicate);
  const observations = workingMemory.observationsByPredicate.get(predicate) ?? [];
  if (extras.length === 0 && observations.length === 0) return derived;
  return [
    ...derived,
    ...extras.map((fact) => ({ args: fact.args, truth: fact.truth ?? ("true" as const) })),
    ...observations.map((obs) => ({ args: obs.args, truth: obs.truth }))
  ];
}

function resolvePhraseConceptTruth(
  nodeId: string,
  conceptName: string,
  workingMemory: WorkingMemoryState
): boolean | undefined {
  let sawPositive = false;
  for (const obs of workingMemory.observationsByNodeId.get(nodeId) ?? []) {
    if (obs.predicate !== "phrase_concept") continue;
    const conceptArg = obs.args[1];
    const polarityArg = obs.args[2];
    if (conceptArg?.kind !== "literal" || conceptArg.value !== conceptName) continue;
    if (polarityArg?.kind === "literal" && polarityArg.value === "negative") return false;
    if (polarityArg?.kind === "literal" && polarityArg.value === "positive") sawPositive = true;
  }
  return sawPositive ? true : undefined;
}

function evaluateFieldProjection(
  nodeId: string,
  spec: FieldProjectionSpec,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): JsonValue | undefined {
  const facts = collectPredicateFacts(spec.derivedPredicate, inferenceState, workingMemory);
  const isUnaryTruth =
    spec.mode === "truth" ||
    spec.mode === "truth_or_phrase" ||
    (spec.mode === "boolean" && spec.argIndex === 0);
  if (isUnaryTruth) {
    const checkIndex = spec.mode === "boolean" ? 0 : spec.argIndex;
    for (const fact of facts) {
      const targetArg = fact.args[checkIndex];
      if (targetArg?.kind === "nodeId" && targetArg.nodeId === nodeId) {
        if (fact.truth === "false") return false;
        if (fact.truth === "true") return true;
      }
    }
    return spec.mode === "truth_or_phrase"
      ? resolvePhraseConceptTruth(nodeId, spec.fieldName, workingMemory)
      : undefined;
  }
  for (const fact of facts) {
    if (fact.truth !== "true") continue;
    const nodeArg = fact.args[0];
    if (nodeArg?.kind !== "nodeId" || nodeArg.nodeId !== nodeId) continue;
    const valueArg = fact.args[spec.argIndex];
    if (valueArg?.kind !== "literal") continue;
    const value = valueArg.value;
    if (spec.mode === "number" && typeof value === "number") return value;
    if (spec.mode === "string" && typeof value === "string") return value;
    if (spec.mode === "boolean" && typeof value === "boolean") return value;
    if (spec.mode === "literal") return value;
  }
  return undefined;
}

function resolveNodeFieldValue(
  node: WorkingMemoryNodeSnapshot,
  field: string,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  aliasIndex: FieldAliasIndex
): JsonValue | undefined {
  if (Object.hasOwn(node.attributes, field)) return node.attributes[field];
  const equivalentKeys = getEquivalentFieldKeys(field, aliasIndex);
  const attrByNormalized = new Map<string, JsonValue>();
  for (const [key, value] of Object.entries(node.attributes)) {
    const normalized = normalizeFieldKey(key);
    if (normalized.length > 0 && !attrByNormalized.has(normalized)) attrByNormalized.set(normalized, value);
  }
  for (const candidateKey of equivalentKeys) {
    const matched = attrByNormalized.get(candidateKey);
    if (matched !== undefined) return matched;
  }
  for (const candidateKey of [field, ...equivalentKeys.filter((key) => key !== field)]) {
    for (const spec of resolveFieldProjections(candidateKey, inferenceState)) {
      const projected = evaluateFieldProjection(node.nodeId, spec, inferenceState, workingMemory);
      if (projected !== undefined) return projected;
    }
  }
  return undefined;
}

/** Resolves a named field value for constraint/selection checks from bindings or bound nodes. */
export function resolveFieldValueForCandidate(
  field: string,
  bindings: Bindings,
  targetNodeId: string | undefined,
  select: GoalSelection | undefined,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): JsonValue | undefined {
  const direct = bindings[field];
  if (direct?.kind === "literal") return direct.value;

  const aliasIndex = buildFieldAliasIndex(inferenceState);
  const candidateNodeIds: string[] = [];
  const selectedTerm = select !== undefined ? bindings[select.targetVar] : undefined;
  if (selectedTerm?.kind === "nodeId") candidateNodeIds.push(selectedTerm.nodeId);
  const itemTerm = bindings.item;
  if (itemTerm?.kind === "nodeId" && !candidateNodeIds.includes(itemTerm.nodeId)) {
    candidateNodeIds.push(itemTerm.nodeId);
  }
  if (targetNodeId !== undefined && !candidateNodeIds.includes(targetNodeId)) {
    candidateNodeIds.push(targetNodeId);
  }

  for (const nodeId of candidateNodeIds) {
    const node = workingMemory.nodes.get(nodeId);
    if (node === undefined) continue;
    const directAttr = resolveNodeFieldValue(node, field, inferenceState, workingMemory, aliasIndex);
    if (directAttr !== undefined) return directAttr;
    if (node.parentId !== undefined) {
      const parent = workingMemory.nodes.get(node.parentId);
      if (parent !== undefined) {
        const parentAttr = resolveNodeFieldValue(parent, field, inferenceState, workingMemory, aliasIndex);
        if (parentAttr !== undefined) return parentAttr;
      }
    }
  }
  return undefined;
}

function parseFormattedPlain(trimmed: string): number | undefined {
  const match = PLAIN_NUMBER_RE.exec(trimmed);
  if (match === null || match[1] === undefined) return undefined;
  const parsed = parseFormattedNumber(match[1], match[2]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseComparableNumeric(value: JsonValue, unit?: string): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const plain = parseFormattedPlain(trimmed);
  if (plain !== undefined) return plain;

  const extracted = extractTypedValues(trimmed);
  if (unit !== undefined && unit.length > 0) {
    const targetUnit = lemmatizeToken(unit.toLowerCase());
    const hit =
      extracted.metrics.find((entry) => entry.unit === targetUnit) ??
      extracted.counts.find((entry) => entry.unit === targetUnit);
    if (hit !== undefined) return hit.value;
  }
  return (
    extracted.currencies[0]?.amount ??
    extracted.ratings[0]?.value ??
    extracted.percents[0]?.value ??
    extracted.metrics[0]?.value ??
    extracted.counts[0]?.value ??
    extracted.abbreviatedNumbers[0]?.value ??
    extracted.durations[0]?.seconds
  );
}

function parseComparableDuration(value: JsonValue, requireHint: boolean): number | undefined {
  if (typeof value === "number") return !requireHint && Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || (requireHint && !DURATION_HINT_RE.test(trimmed))) return undefined;
  const extracted = extractTypedValues(trimmed);
  if (extracted.durations[0] !== undefined) return extracted.durations[0].seconds;
  return requireHint ? undefined : parseFormattedPlain(trimmed);
}

function parseComparableDate(value: JsonValue, allowBareYear: boolean): ParsedDateComparable | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !allowBareYear) return undefined;
    const isYear = Number.isInteger(value) && value >= 1000 && value <= 9999;
    return { kind: "epoch", value: isYear ? Date.UTC(value, 0, 1) : value };
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const extracted = extractTypedValues(trimmed);
  const dt = extracted.dateTimes[0];
  if (dt !== undefined) {
    const parsed = Date.parse(dt.isoDateTime);
    if (Number.isFinite(parsed)) return { kind: "epoch", value: parsed };
  }
  const date = extracted.dates[0];
  if (date !== undefined) {
    return date.year > 0
      ? { kind: "epoch", value: Date.UTC(date.year, date.month - 1, date.day) }
      : { kind: "yearless", value: date.isoDate };
  }
  if (extracted.relativeTimes[0] !== undefined) {
    return { kind: "relative", value: extracted.relativeTimes[0].deltaSeconds };
  }
  if (allowBareYear) {
    const yearMatch = BARE_YEAR_RE.exec(trimmed);
    if (yearMatch?.[1] !== undefined) return { kind: "epoch", value: Date.UTC(Number(yearMatch[1]), 0, 1) };
  }
  return undefined;
}

function compareDatePair(left: ParsedDateComparable, right: ParsedDateComparable): number | undefined {
  if (left.kind !== right.kind) return undefined;
  if (left.kind === "yearless" && right.kind === "yearless") return compareCodeUnits(left.value, right.value);
  if (left.kind !== "yearless" && right.kind !== "yearless") {
    return left.value === right.value ? 0 : left.value < right.value ? -1 : 1;
  }
  return undefined;
}

function compareTypedOrder(
  left: JsonValue, right: JsonValue, valueKind?: GoalFilterValueKind, unit?: string
): number | undefined {
  if (valueKind === "text") {
    return typeof left === "string" && typeof right === "string"
      ? compareCodeUnits(left.trim().toLowerCase(), right.trim().toLowerCase())
      : undefined;
  }
  if (valueKind === "date" || valueKind === undefined) {
    const lDate = parseComparableDate(left, valueKind === "date");
    const rDate = parseComparableDate(right, valueKind === "date");
    const cmp = lDate !== undefined && rDate !== undefined ? compareDatePair(lDate, rDate) : undefined;
    if (cmp !== undefined) return cmp;
    if (valueKind === "date") return undefined;
  }
  if (valueKind === "duration" || valueKind === undefined) {
    const hasHint =
      (typeof left === "string" && DURATION_HINT_RE.test(left)) ||
      (typeof right === "string" && DURATION_HINT_RE.test(right));
    if (valueKind === "duration" || hasHint) {
      const lDur = parseComparableDuration(left, false);
      const rDur = parseComparableDuration(right, false);
      if (lDur !== undefined && rDur !== undefined) return lDur === rDur ? 0 : lDur < rDur ? -1 : 1;
    }
    if (valueKind === "duration") return undefined;
  }
  const lNum = parseComparableNumeric(left, unit);
  const rNum = parseComparableNumeric(right, unit);
  return lNum !== undefined && rNum !== undefined ? (lNum === rNum ? 0 : lNum < rNum ? -1 : 1) : undefined;
}

/**
 * Compares two JSON field values deterministically for sorting (`< 0`, `0`, `> 0`),
 * understanding dates, relative ages, durations, formatted numbers/metrics, and text.
 */
export function compareFieldValues(
  left: JsonValue, right: JsonValue, valueKind?: GoalFilterValueKind, unit?: string
): number {
  const ordered = compareTypedOrder(left, right, valueKind, unit);
  if (ordered !== undefined) return ordered;
  if (typeof left === "boolean" && typeof right === "boolean") return Number(left) - Number(right);
  return compareCodeUnits(String(left).trim().toLowerCase(), String(right).trim().toLowerCase());
}

function valuesEqual(
  actual: JsonValue, expected: JsonValue, valueKind?: GoalFilterValueKind, unit?: string
): boolean {
  if (actual === expected) return true;
  if (valueKind === "date" || valueKind === "duration" || valueKind === "number") {
    return compareTypedOrder(actual, expected, valueKind, unit) === 0;
  }
  if (typeof actual === "string" && typeof expected === "string") {
    const lDate = parseComparableDate(actual, false);
    const rDate = parseComparableDate(expected, false);
    if (lDate !== undefined && rDate !== undefined && compareDatePair(lDate, rDate) === 0) return true;
    return actual.trim().toLowerCase() === expected.trim().toLowerCase();
  }
  if (typeof actual === "number" || typeof expected === "number") {
    const lNum = parseComparableNumeric(actual, unit);
    const rNum = parseComparableNumeric(expected, unit);
    return lNum !== undefined && rNum !== undefined && lNum === rNum;
  }
  return false;
}

function resolveExpectedConstraintValue(
  term: FactTerm, bindings: Bindings, inputBindings: Readonly<Record<string, JsonValue>>
): JsonValue | undefined {
  const substituted = substituteTerm(term, bindings);
  if (substituted.kind === "literal") return substituted.value;
  if (substituted.kind === "nodeId") return substituted.nodeId;
  return Object.hasOwn(inputBindings, substituted.name) ? inputBindings[substituted.name] : undefined;
}

/** Evaluates one constraint or filter predicate against an extracted/resolved JSON value. */
export function evaluateGoalPredicateValue(
  predicate: GoalPredicateSpec,
  actual: JsonValue,
  expected: JsonValue,
  isSubtypeOf?: (child: string, ancestor: string) => boolean
): boolean {
  switch (predicate.operator) {
    case "eq":
      return valuesEqual(actual, expected, predicate.valueKind, predicate.unit);
    case "neq":
      return !valuesEqual(actual, expected, predicate.valueKind, predicate.unit);
    case "lt":
    case "lte":
    case "gt":
    case "gte": {
      const cmp = compareTypedOrder(actual, expected, predicate.valueKind, predicate.unit);
      if (cmp === undefined) return false;
      if (predicate.operator === "lt") return cmp < 0;
      if (predicate.operator === "lte") return cmp <= 0;
      return predicate.operator === "gt" ? cmp > 0 : cmp >= 0;
    }
    case "contains": {
      if (typeof actual === "string" && typeof expected === "string") {
        const hay = analyzeText(actual);
        const needle = analyzeText(expected);
        return hay.normalized.includes(needle.normalized) || hay.lemmas.join(" ").includes(needle.lemmas.join(" "));
      }
      return Array.isArray(actual) && actual.some((entry) => valuesEqual(entry, expected, predicate.valueKind, predicate.unit));
    }
    case "in": {
      if (Array.isArray(expected)) {
        return expected.some((entry) => valuesEqual(actual, entry, predicate.valueKind, predicate.unit));
      }
      if (typeof actual === "string" && typeof expected === "string") {
        return expected.split(",").map((part) => part.trim()).some((part) => valuesEqual(actual, part, predicate.valueKind, predicate.unit));
      }
      return valuesEqual(actual, expected, predicate.valueKind, predicate.unit);
    }
    case "matches_concept": {
      if (typeof actual !== "string" || typeof expected !== "string") return false;
      const expectedLower = expected.toLowerCase();
      if (isSubtypeOf !== undefined && isSubtypeOf(actual.toLowerCase(), expectedLower)) return true;
      const expectedAnalyzed = analyzeText(expected);
      const expectedNormalized = expectedAnalyzed.normalized;
      const expectedContentLemmas = expectedAnalyzed.tokens
        .filter((token) => !CONCEPT_RETRACT_STOP_WORDS.has(token))
        .map((token) => lemmatizeToken(lemmatizeToken(token)))
        .filter((lemma) => lemma.length > 0);
      const activeLemmas = new Set<string>();
      let matchedVerbatim = false;
      for (const clause of classifyConceptClauses(actual, expectedAnalyzed.tokens)) {
        if (clause.counterfactual) {
          const retracted = new Set<string>();
          for (const lemma of clause.lemmas) {
            activeLemmas.delete(lemma);
            retracted.add(lemmatizeToken(lemma));
          }
          if (
            matchedVerbatim &&
            ((expectedNormalized.length > 0 && clause.normalized.includes(expectedNormalized)) ||
              expectedContentLemmas.some((lemma) => retracted.has(lemma)))
          ) {
            matchedVerbatim = false;
          }
          continue;
        }
        for (const lemma of clause.lemmas) activeLemmas.add(lemma);
        if (expectedNormalized.length > 0 && clause.normalized.includes(expectedNormalized)) {
          matchedVerbatim = true;
        }
      }
      if (isSubtypeOf !== undefined) {
        for (const lemma of activeLemmas) {
          if (isSubtypeOf(lemma, expectedLower)) return true;
        }
      }
      return matchedVerbatim;
    }
  }
}

/**
 * Evaluates `goal.constraints` over a candidate binding set.
 * Returns `{ passed: true }` or `{ passed: false, detail }` when a constraint is violated.
 */
export function evaluateGoalConstraintsForCandidate(
  constraints: readonly GoalConstraint[] | undefined,
  select: GoalSelection | undefined,
  bindings: Bindings,
  targetNodeId: string | undefined,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  inputBindings: Readonly<Record<string, JsonValue>>
): { readonly passed: boolean; readonly detail?: string } {
  if (constraints === undefined || constraints.length === 0) return { passed: true };
  const targetVarBound = select !== undefined && bindings[select.targetVar] !== undefined;
  if (select !== undefined && !targetVarBound) return { passed: true };

  for (const constraint of constraints) {
    const expected = resolveExpectedConstraintValue(constraint.value, bindings, inputBindings);
    if (expected === undefined) {
      return { passed: false, detail: `Constraint "${constraint.field} ${constraint.operator}" has unresolved expected value.` };
    }
    const fields =
      constraint.targetFields !== undefined && constraint.targetFields.length > 0
        ? constraint.targetFields
        : [constraint.field];
    const resolvedValues: { readonly field: string; readonly value: JsonValue }[] = [];
    for (const candidateField of fields) {
      const value = resolveFieldValueForCandidate(candidateField, bindings, targetNodeId, select, inferenceState, workingMemory);
      if (value !== undefined) resolvedValues.push({ field: candidateField, value });
    }
    if (resolvedValues.length === 0) {
      if (targetVarBound) {
        return { passed: false, detail: `Constraint "${constraint.field} ${constraint.operator}" missing value on target "${select.targetVar}".` };
      }
      continue;
    }
    const evalEntry = (entry: { readonly value: JsonValue }) =>
      evaluateGoalPredicateValue(constraint, entry.value, expected, inferenceState.kb.isSubtypeOf);
    const matches = constraint.operator === "neq" ? resolvedValues.every(evalEntry) : resolvedValues.some(evalEntry);
    if (!matches) {
      const sample = resolvedValues[0];
      return { passed: false, detail: `Constraint failed: ${sample?.field ?? constraint.field} (${String(sample?.value)}) ${constraint.operator} ${String(expected)}.` };
    }
  }
  return { passed: true };
}
