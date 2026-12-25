import {
  computeKnowledgePackDigest,
  conceptLexiconEntrySchema,
  factRuleSchema,
  knowledgeFactSchema,
  knowledgePackSchema,
  transitionRuleSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ActionSafetyLevel,
  ConceptLexiconEntry,
  ConditionClause,
  ConnectionRule,
  EvidenceGrade,
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack,
  KnowledgePackDigestInput,
  LexiconPartOfSpeech,
  Polarity,
  TransitionExpectation,
  TransitionRule,
  TruthValue
} from "../../../packages/contracts/src/connections.ts";
import { filterCyclicIsAFacts, type IsACycleFilterStats } from "../full-global/index.ts";

/** Strictly allowed permissive license identifiers for L2 environment packs. */
export const ALLOWED_PERMISSIVE_LICENSES: ReadonlySet<string> = new Set([
  "Apache-2.0",
  "MIT",
  "CC0-1.0",
  "CC-BY-4.0",
  "W3C-Software-and-Document",
  "W3C-20150513"
]);

const FORBIDDEN_LICENSE_PATTERN =
  /\b(?:cc[\s-]*by[\s-]*sa|cc[\s-]*by[\s-]*nc|share[\s-]*alike|non[\s-]*commercial|gpl|agpl|lgpl|copyleft|proprietary)\b/iu;

export function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

export function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

export function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

export function whenClause(
  factAtom: FactAtom,
  expectedTruth: TruthValue = "true"
): ConditionClause {
  return { atom: factAtom, expectedTruth };
}

export function makeFact(input: {
  readonly id: string;
  readonly predicate: string;
  readonly args: readonly (string | number | boolean | null | FactTerm)[];
  readonly layer?: KnowledgeLayer;
  readonly evidenceGrade?: EvidenceGrade;
  readonly source: string;
  readonly license: string;
  readonly truth?: TruthValue;
}): KnowledgeFact {
  assertPermissiveLicenseToken(input.license, `fact:${input.id}`);
  const normalizedArgs: FactTerm[] = input.args.map((entry) =>
    entry !== null && typeof entry === "object" ? entry : lit(entry)
  );
  return knowledgeFactSchema.parse({
    id: input.id,
    predicate: input.predicate,
    args: normalizedArgs,
    layer: input.layer ?? "l2_environment",
    evidenceGrade: input.evidenceGrade ?? "validated",
    source: input.source,
    license: input.license,
    ...(input.truth !== undefined ? { truth: input.truth } : {})
  });
}

export function makeLexicon(input: {
  readonly id: string;
  readonly concept: string;
  readonly surfaceForms: readonly string[];
  readonly polarity?: Polarity;
  readonly partOfSpeech?: LexiconPartOfSpeech;
  readonly layer?: KnowledgeLayer;
  readonly evidenceGrade?: EvidenceGrade;
  readonly matchWeight?: number;
  readonly synonyms?: readonly string[];
  readonly negatesConcepts?: readonly string[];
  readonly source: string;
  readonly license: string;
}): ConceptLexiconEntry {
  assertPermissiveLicenseToken(input.license, `lexicon:${input.id}`);
  const defaultWeight = input.surfaceForms.some((form) => !form.trim().includes(" "))
    ? 0.8
    : 0.98;
  return conceptLexiconEntrySchema.parse({
    id: input.id,
    concept: input.concept,
    surfaceForms: [...new Set(input.surfaceForms.map((f) => f.trim()).filter((f) => f.length >= 2))],
    polarity: input.polarity ?? "neutral",
    partOfSpeech: input.partOfSpeech ?? "phrase",
    layer: input.layer ?? "l2_environment",
    evidenceGrade: input.evidenceGrade ?? "validated",
    matchWeight: input.matchWeight ?? defaultWeight,
    ...(input.synonyms !== undefined && input.synonyms.length > 0
      ? { synonyms: [...new Set(input.synonyms.map((s) => s.trim()).filter((s) => s.length >= 2))] }
      : {}),
    ...(input.negatesConcepts !== undefined && input.negatesConcepts.length > 0
      ? { negatesConcepts: [...new Set(input.negatesConcepts)] }
      : {}),
    source: input.source,
    license: input.license
  });
}

export function makeFactRule(input: {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly stratum: number;
  readonly when: readonly ConditionClause[];
  readonly assert: FactAtom;
  readonly assertTruth?: TruthValue;
  readonly source: string;
  readonly license: string;
  readonly supportCount?: number;
  readonly distinctContextCount?: number;
  readonly evidenceGrade?: EvidenceGrade;
}): FactRule {
  assertPermissiveLicenseToken(input.license, `fact_rule:${input.id}`);
  return factRuleSchema.parse({
    kind: "fact",
    id: input.id,
    name: input.name,
    ...(input.description !== undefined ? { description: input.description } : {}),
    stratum: input.stratum,
    layer: "l2_environment",
    evidenceGrade: input.evidenceGrade ?? "validated",
    provenance: {
      supportCount: input.supportCount ?? 5,
      distinctContextCount: input.distinctContextCount ?? 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: input.when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: [input.source],
      logicalCounterexampleIds: [],
      source: input.source
    },
    when: [...input.when],
    assert: input.assert,
    assertTruth: input.assertTruth ?? "true",
    enabled: true
  });
}

export function makeTransitionRule(input: {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly when: readonly ConditionClause[];
  readonly action: string;
  readonly target?: FactTerm;
  readonly params?: Readonly<Record<string, FactTerm>>;
  readonly expect?: readonly TransitionExpectation[];
  readonly safety: ActionSafetyLevel;
  readonly source: string;
  readonly license: string;
  readonly supportCount?: number;
  readonly distinctContextCount?: number;
  readonly specificity?: number;
  readonly evidenceGrade?: EvidenceGrade;
}): TransitionRule {
  assertPermissiveLicenseToken(input.license, `transition_rule:${input.id}`);
  return transitionRuleSchema.parse({
    kind: "transition",
    id: input.id,
    name: input.name,
    ...(input.description !== undefined ? { description: input.description } : {}),
    layer: "l2_environment",
    evidenceGrade: input.evidenceGrade ?? "validated",
    provenance: {
      supportCount: input.supportCount ?? 5,
      distinctContextCount: input.distinctContextCount ?? 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: input.specificity ?? input.when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: [input.source],
      logicalCounterexampleIds: [],
      source: input.source
    },
    when: [...input.when],
    do: {
      action: input.action,
      ...(input.target !== undefined ? { target: input.target } : {}),
      ...(input.params !== undefined ? { params: { ...input.params } } : {})
    },
    expect: input.expect !== undefined ? [...input.expect] : [],
    safety: input.safety,
    enabled: true
  });
}

/** Rejects any non-permissive or share-alike/non-commercial license token. */
export function assertPermissiveLicenseToken(raw: string, context: string): void {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`env_pack.missing_license:${context}`);
  }
  if (FORBIDDEN_LICENSE_PATTERN.test(trimmed)) {
    throw new Error(`env_pack.forbidden_license:${context}:${trimmed}`);
  }
  const parts = trimmed
    .split(/\s+(?:AND|\|)\s+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (!ALLOWED_PERMISSIVE_LICENSES.has(part)) {
      throw new Error(`env_pack.unapproved_license:${context}:${part}`);
    }
  }
}

/** Audits every record inside an assembled `KnowledgePack` for strict permissive licensing. */
export function assertPackStrictlyPermissive(pack: KnowledgePack): void {
  if (pack.license === undefined || FORBIDDEN_LICENSE_PATTERN.test(pack.license)) {
    throw new Error(`env_pack.pack_license_rejected:${pack.id}:${pack.license ?? "missing"}`);
  }
  for (const fact of pack.facts) {
    assertPermissiveLicenseToken(fact.license ?? "", `fact:${fact.id}`);
  }
  for (const entry of pack.lexicon) {
    assertPermissiveLicenseToken(entry.license ?? "", `lexicon:${entry.id}`);
  }
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function mergeList(left: readonly string[] | undefined, right: readonly string[] | undefined): string[] | undefined {
  const merged = [...new Set([...(left ?? []), ...(right ?? [])])].sort(compareText);
  return merged.length > 0 ? merged : undefined;
}

function mergeMetadata(left: string | undefined, right: string | undefined): string | undefined {
  const parts = [...new Set([left, right].flatMap((v) => v?.split(" | ").filter(Boolean) ?? []))]
    .sort(compareText);
  return parts.length > 0 ? parts.join(" | ") : undefined;
}

export type AssembledEnvPack = {
  readonly pack: KnowledgePack;
  readonly isACycleStats: IsACycleFilterStats;
  readonly duplicatesMerged: { readonly facts: number; readonly lexicon: number; readonly rules: number };
};

/**
 * Deduplicates facts/lexicon/rules, quarantines any `is_a` cycles (requiring 0 remaining),
 * validates strict permissive licenses, computes the canonical SHA-256 digest, and parses
 * with `knowledgePackSchema`.
 */
export function assembleEnvPack(input: {
  readonly id: string;
  readonly version: string;
  readonly name: string;
  readonly description: string;
  readonly environmentId: string;
  readonly dependsOn: readonly string[];
  readonly licenseExpression: string;
  readonly licenseNotice: string;
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly rules: readonly ConnectionRule[];
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>;
}): AssembledEnvPack {
  assertPermissiveLicenseToken(input.licenseExpression, `pack:${input.id}`);

  const dedupedFacts: KnowledgeFact[] = [];
  const factIndexByKey = new Map<string, number>();
  const factKeyById = new Map<string, string>();
  const duplicatesMerged = { facts: 0, lexicon: 0, rules: 0 };

  for (const fact of input.facts) {
    assertPermissiveLicenseToken(fact.license ?? "", `fact:${fact.id}`);
    const key = `${fact.predicate}|${JSON.stringify(fact.args)}`;
    const existingIndex = factIndexByKey.get(key);
    if (existingIndex !== undefined) {
      duplicatesMerged.facts += 1;
      const existing = dedupedFacts[existingIndex];
      if (existing !== undefined) {
        const mergedSource = mergeMetadata(existing.source, fact.source);
        const mergedLicense = mergeMetadata(existing.license, fact.license);
        dedupedFacts[existingIndex] = knowledgeFactSchema.parse({
          ...existing,
          ...(mergedSource !== undefined ? { source: mergedSource } : {}),
          ...(mergedLicense !== undefined ? { license: mergedLicense } : {})
        });
      }
      continue;
    }
    const existingKey = factKeyById.get(fact.id);
    if (existingKey !== undefined && existingKey !== key) {
      throw new Error(`env_pack.duplicate_fact_id_conflict:${fact.id}`);
    }
    factIndexByKey.set(key, dedupedFacts.length);
    factKeyById.set(fact.id, key);
    dedupedFacts.push(fact);
  }

  const dedupedLexicon: ConceptLexiconEntry[] = [];
  const lexiconIndexById = new Map<string, number>();
  for (const entry of input.lexicon) {
    assertPermissiveLicenseToken(entry.license ?? "", `lexicon:${entry.id}`);
    const existingIndex = lexiconIndexById.get(entry.id);
    if (existingIndex !== undefined) {
      duplicatesMerged.lexicon += 1;
      const existing = dedupedLexicon[existingIndex];
      if (existing !== undefined) {
        if (existing.concept !== entry.concept) {
          throw new Error(`env_pack.duplicate_lexicon_id_conflict:${entry.id}`);
        }
        const mergedSynonyms = mergeList(existing.synonyms, entry.synonyms);
        const mergedNegates = mergeList(existing.negatesConcepts, entry.negatesConcepts);
        const mergedSource = mergeMetadata(existing.source, entry.source);
        const mergedLicense = mergeMetadata(existing.license, entry.license);
        dedupedLexicon[existingIndex] = conceptLexiconEntrySchema.parse({
          ...existing,
          surfaceForms: [...new Set([...existing.surfaceForms, ...entry.surfaceForms])].sort(compareText),
          ...(mergedSynonyms !== undefined ? { synonyms: mergedSynonyms } : {}),
          ...(mergedNegates !== undefined ? { negatesConcepts: mergedNegates } : {}),
          matchWeight: Math.max(existing.matchWeight ?? 0, entry.matchWeight ?? 0),
          ...(mergedSource !== undefined ? { source: mergedSource } : {}),
          ...(mergedLicense !== undefined ? { license: mergedLicense } : {})
        });
      }
      continue;
    }
    lexiconIndexById.set(entry.id, dedupedLexicon.length);
    dedupedLexicon.push(entry);
  }

  const dedupedRules: ConnectionRule[] = [];
  const seenRuleIds = new Set<string>();
  for (const rule of input.rules) {
    if (seenRuleIds.has(rule.id)) {
      duplicatesMerged.rules += 1;
      continue;
    }
    seenRuleIds.add(rule.id);
    dedupedRules.push(rule);
  }

  const cycleFiltered = filterCyclicIsAFacts(dedupedFacts);
  if (cycleFiltered.stats.cycleEdgesRemoved > 0 || cycleFiltered.stats.selfLoopsRemoved > 0) {
    throw new Error(
      `env_pack.is_a_cycle_detected:${input.id}:self=${String(cycleFiltered.stats.selfLoopsRemoved)}:cycle=${String(cycleFiltered.stats.cycleEdgesRemoved)}`
    );
  }

  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: input.id,
    version: input.version,
    name: input.name,
    description: input.description,
    layer: "l2_environment",
    environmentId: input.environmentId,
    dependsOn: [...input.dependsOn],
    license: `SPDX-License-Expression: ${input.licenseExpression}\n${input.licenseNotice}`,
    facts: [...cycleFiltered.keptFacts],
    lexicon: dedupedLexicon,
    rules: dedupedRules,
    ...(input.metadata !== undefined ? { metadata: { ...input.metadata } } : {})
  };
  const pack = knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });
  assertPackStrictlyPermissive(pack);

  return {
    pack,
    isACycleStats: cycleFiltered.stats,
    duplicatesMerged
  };
}

/** Sanitizes an arbitrary identifier fragment into a lowercase snake_case concept slug. */
export function toConceptSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}
