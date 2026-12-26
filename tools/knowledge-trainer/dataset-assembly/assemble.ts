import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgeFact,
  KnowledgePack,
  KnowledgePackDigestInput,
  TruthValue
} from "../../../packages/contracts/src/connections.ts";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  verifyKnowledgeBase,
  type KnowledgeVerificationResult
} from "../../../packages/fluxiq/src/runtime/connections/index.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon
} from "./domain-filter.ts";
import type { SchemaOrgExtractionResult } from "./schema-org.ts";
import type { WordNetExtractionResult } from "./wordnet.ts";

function variable(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom, expectedTruth: TruthValue = "true"): ConditionClause {
  return { atom: factAtom, expectedTruth };
}

function buildUniversalV1FactRule(input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly stratum: number;
  readonly when: readonly ConditionClause[];
  readonly assert: FactAtom;
  readonly assertTruth?: TruthValue;
}): FactRule {
  return {
    kind: "fact",
    id: input.id,
    name: input.name,
    description: input.description,
    stratum: input.stratum,
    layer: "l1_global",
    evidenceGrade: "promoted",
    provenance: {
      supportCount: 1,
      distinctContextCount: 1,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: input.when.length,
      recencyMs: 0,
      linguisticMatchStrength: 1,
      supportIds: ["fluxiq-global-v1"],
      logicalCounterexampleIds: [],
      source: "fluxiq-global-v1"
    },
    when: [...input.when],
    assert: input.assert,
    assertTruth: input.assertTruth ?? "true",
    enabled: true
  };
}

/**
 * Additional deterministic, domain-neutral, strictly stratified universal L1 FactRules
 * extending Global Model v0 across strata 0-2.
 */
export const UNIVERSAL_V1_EXTRA_L1_RULES: readonly FactRule[] = [
  // Stratum 0: typed value & Schema.org status propagations
  buildUniversalV1FactRule({
    id: "l1.v1.rule.container-discount",
    name: "Propagate percentage value to parent container",
    description: "Propagates a grounded percentage observation on a child node to its parent container.",
    stratum: 0,
    when: [
      whenClause(atom("parsed_percent", variable("node", "nodeId"), variable("percent", "number"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("container_discount", variable("parent", "nodeId"), variable("percent", "number"))
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.container-quantity",
    name: "Propagate counted quantity to parent container",
    description: "Propagates a grounded count/unit observation on a child node to its parent container.",
    stratum: 0,
    when: [
      whenClause(
        atom(
          "parsed_count",
          variable("node", "nodeId"),
          variable("count", "number"),
          variable("unit", "string")
        )
      ),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom(
      "container_quantity",
      variable("parent", "nodeId"),
      variable("count", "number"),
      variable("unit", "string")
    )
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.container-date",
    name: "Propagate ISO date to parent container",
    description: "Propagates a grounded date observation on a child node to its parent container.",
    stratum: 0,
    when: [
      whenClause(atom("parsed_date", variable("node", "nodeId"), variable("isoDate", "string"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("container_date", variable("parent", "nodeId"), variable("isoDate", "string"))
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.item-discontinued",
    name: "Propagate discontinued status to parent container",
    description: "Marks a parent container discontinued when a child node grounds Schema.org discontinued status.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("discontinued"), literal("negative"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("item_discontinued", variable("parent", "nodeId"))
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.view-state-order-delivered",
    name: "Detect order delivered view state",
    description: "Asserts view_state(order_delivered) when any node grounds positive Schema.org OrderDelivered.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("order_delivered"), literal("positive")))
    ],
    assert: atom("view_state", literal("order_delivered"))
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.view-state-order-cancelled",
    name: "Detect order cancelled view state",
    description: "Asserts view_state(order_cancelled) when any node grounds negative Schema.org OrderCancelled.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("order_cancelled"), literal("negative")))
    ],
    assert: atom("view_state", literal("order_cancelled"))
  }),

  // Stratum 1: derived control availability and discounted offer state
  buildUniversalV1FactRule({
    id: "l1.v1.rule.control-unavailable-discontinued",
    name: "Flag add-to-cart control inside discontinued item",
    description: "Marks an add_to_cart control unavailable when its parent item container is discontinued.",
    stratum: 1,
    when: [
      whenClause(atom("item_discontinued", variable("parent", "nodeId"))),
      whenClause(atom("child_of", variable("control", "nodeId"), variable("parent", "nodeId"))),
      whenClause(atom("phrase_concept", variable("control", "nodeId"), literal("add_to_cart"), literal("positive")))
    ],
    assert: atom("control_unavailable", variable("control", "nodeId"))
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.container-discounted-offer",
    name: "Classify container with price and discount percentage",
    description: "Marks a parent container as a discounted offer when both price and percentage discount are present.",
    stratum: 1,
    when: [
      whenClause(
        atom(
          "container_price",
          variable("parent", "nodeId"),
          variable("amount", "number"),
          variable("currency", "string")
        )
      ),
      whenClause(atom("container_discount", variable("parent", "nodeId"), variable("percent", "number")))
    ],
    assert: atom("container_discounted_offer", variable("parent", "nodeId"))
  }),

  // Stratum 5: extended workflow completion/cancellation states (strictly above view_state S0-S3 and view_blocked S4)
  buildUniversalV1FactRule({
    id: "l1.v1.rule.workflow-status-delivered",
    name: "Derive completed workflow status from delivered order",
    description: "Marks workflow_status as completed when order_delivered is observed.",
    stratum: 5,
    when: [whenClause(atom("view_state", literal("order_delivered")))],
    assert: atom("workflow_status", literal("completed"))
  }),
  buildUniversalV1FactRule({
    id: "l1.v1.rule.workflow-status-cancelled",
    name: "Derive cancelled workflow status from cancelled order",
    description: "Marks workflow_status as cancelled when order_cancelled is observed.",
    stratum: 5,
    when: [whenClause(atom("view_state", literal("order_cancelled")))],
    assert: atom("workflow_status", literal("cancelled"))
  })
];

function canonicalFactSignature(fact: KnowledgeFact): string {
  const argsKey = fact.args
    .map((arg) => {
      if (arg.kind === "literal") return `L:${JSON.stringify(arg.value)}`;
      if (arg.kind === "variable") return `V:${arg.name}:${arg.valueType ?? ""}`;
      return `N:${arg.nodeId}`;
    })
    .join(",");
  return `${fact.predicate}(${argsKey})`;
}

function deduplicateFacts(groups: readonly (readonly KnowledgeFact[])[]): {
  readonly facts: readonly KnowledgeFact[];
  readonly duplicateCount: number;
} {
  const kept: KnowledgeFact[] = [];
  const seenIds = new Set<string>();
  const seenSignatures = new Set<string>();
  let duplicateCount = 0;

  for (const group of groups) {
    for (const fact of group) {
      const signature = canonicalFactSignature(fact);
      if (seenIds.has(fact.id) || seenSignatures.has(signature)) {
        duplicateCount += 1;
        continue;
      }
      seenIds.add(fact.id);
      seenSignatures.add(signature);
      kept.push(fact);
    }
  }

  return { facts: kept, duplicateCount };
}

function deduplicateLexicon(groups: readonly (readonly ConceptLexiconEntry[])[]): {
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly duplicateCount: number;
} {
  const kept: ConceptLexiconEntry[] = [];
  const seenIds = new Set<string>();
  let duplicateCount = 0;

  for (const group of groups) {
    for (const entry of group) {
      if (seenIds.has(entry.id)) {
        duplicateCount += 1;
        continue;
      }
      seenIds.add(entry.id);
      const uniqueForms = [...new Set(entry.surfaceForms.map((f) => f.trim()).filter((f) => f.length > 0))];
      const formSet = new Set(uniqueForms.map((f) => f.toLowerCase()));
      const uniqueSynonyms =
        entry.synonyms !== undefined
          ? [
              ...new Set(
                entry.synonyms
                  .map((s) => s.trim())
                  .filter((s) => s.length > 0 && !formSet.has(s.toLowerCase()))
              )
            ]
          : [];

      if (uniqueForms.length === 0) {
        duplicateCount += 1;
        continue;
      }

      kept.push({
        ...entry,
        surfaceForms: uniqueForms,
        ...(uniqueSynonyms.length > 0 ? { synonyms: uniqueSynonyms } : {})
      });
    }
  }

  return { lexicon: kept, duplicateCount };
}

function deduplicateRules(groups: readonly (readonly ConnectionRule[])[]): {
  readonly rules: readonly ConnectionRule[];
  readonly duplicateCount: number;
} {
  const kept: ConnectionRule[] = [];
  const seenIds = new Set<string>();
  let duplicateCount = 0;

  for (const group of groups) {
    for (const rule of group) {
      if (seenIds.has(rule.id)) {
        duplicateCount += 1;
        continue;
      }
      seenIds.add(rule.id);
      kept.push(rule);
    }
  }

  return { rules: kept, duplicateCount };
}

export type AssembleGlobalModelV1Input = {
  readonly schemaOrg: SchemaOrgExtractionResult;
  readonly wordNet: WordNetExtractionResult;
  readonly extraRules?: readonly FactRule[];
};

export type GlobalModelV1AssemblyStats = {
  readonly totalFacts: number;
  readonly totalLexiconEntries: number;
  readonly totalRules: number;
  readonly v0Facts: number;
  readonly schemaOrgFactsAdded: number;
  readonly wordNetFactsAdded: number;
  readonly duplicateFactsDropped: number;
  readonly v0LexiconEntries: number;
  readonly schemaOrgLexiconAdded: number;
  readonly wordNetLexiconAdded: number;
  readonly duplicateLexiconDropped: number;
  readonly filteredDomainFactsDropped: number;
  readonly filteredDomainLexiconDropped: number;
  readonly filteredDomainPhrasesDropped: number;
  readonly verifierErrors: number;
  readonly verifierWarnings: number;
};

export type AssembleGlobalModelV1Result = {
  readonly pack: KnowledgePack;
  readonly verification: KnowledgeVerificationResult;
  readonly stats: GlobalModelV1AssemblyStats;
};

/**
 * Deterministically merges `FLUXIQ_GLOBAL_MODEL_V0`, parsed Schema.org JSON-LD ontology,
 * parsed Open English WordNet YAML clusters, and universal stratified L1 `FactRule`s,
 * validates against `knowledgePackSchema` and Core's Static Knowledge Verifier, and
 * stamps the canonical SHA-256 digest.
 */
export function assembleGlobalModelV1(
  input: AssembleGlobalModelV1Input
): AssembleGlobalModelV1Result {
  const schemaFactsClean = filterDomainNeutralFacts(input.schemaOrg.facts);
  const wordNetFactsClean = filterDomainNeutralFacts(input.wordNet.facts);
  const schemaLexClean = filterDomainNeutralLexicon(input.schemaOrg.lexicon);
  const wordNetLexClean = filterDomainNeutralLexicon(input.wordNet.lexicon);

  const mergedFacts = deduplicateFacts([
    FLUXIQ_GLOBAL_MODEL_V0.facts,
    schemaFactsClean.kept,
    wordNetFactsClean.kept
  ]);

  const mergedLexicon = deduplicateLexicon([
    FLUXIQ_GLOBAL_MODEL_V0.lexicon,
    schemaLexClean.kept,
    wordNetLexClean.kept
  ]);

  const mergedRules = deduplicateRules([
    FLUXIQ_GLOBAL_MODEL_V0.rules,
    UNIVERSAL_V1_EXTRA_L1_RULES,
    input.extraRules ?? []
  ]);

  const v0FactCount = FLUXIQ_GLOBAL_MODEL_V0.facts.length;
  const schemaOrgFactsAdded = mergedFacts.facts.filter(
    (fact) => fact.source === "schema.org-jsonld"
  ).length;
  const wordNetFactsAdded = mergedFacts.facts.filter(
    (fact) => fact.source === "oewn-yaml"
  ).length;

  const v0LexCount = FLUXIQ_GLOBAL_MODEL_V0.lexicon.length;
  const schemaOrgLexiconAdded = mergedLexicon.lexicon.filter(
    (entry) => entry.source === "schema.org-jsonld"
  ).length;
  const wordNetLexiconAdded = mergedLexicon.lexicon.filter(
    (entry) => entry.source === "oewn-yaml"
  ).length;

  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.global-model.v1",
    version: "1.0.0",
    name: "FluxIQ Global Model v1",
    description:
      "Deterministically assembled domain-neutral L1 Global Model combining FluxIQ seed primitives, official Schema.org JSON-LD (Apache-2.0) ontology, official Open English WordNet YAML (CC-BY-4.0) synsets, and verified stratified L1 FactRules.",
    layer: "l1_global",
    license: "Apache-2.0 AND CC-BY-4.0",
    facts: [...mergedFacts.facts],
    lexicon: [...mergedLexicon.lexicon],
    rules: [...mergedRules.rules],
    metadata: {
      assemblyMode: "zero-llm-deterministic",
      sources: ["fluxiq-global-v0", "schema.org-jsonld", "oewn-yaml"],
      factCount: mergedFacts.facts.length,
      lexiconCount: mergedLexicon.lexicon.length,
      ruleCount: mergedRules.rules.length
    }
  };

  const pack = knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });

  const verification = verifyKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT, {
    rejectShadowedRules: true
  });

  const verifierErrors = verification.issues.filter((i) => i.severity === "error").length;
  const verifierWarnings = verification.issues.filter((i) => i.severity === "warning").length;

  if (!verification.ok || verifierErrors > 0) {
    const summary = verification.issues
      .map((i) => `[${i.severity}:${i.code}] ${i.message}`)
      .join("; ");
    throw new Error(`global_model_v1.verification_failed:${summary}`);
  }

  return {
    pack,
    verification,
    stats: {
      totalFacts: pack.facts.length,
      totalLexiconEntries: pack.lexicon.length,
      totalRules: pack.rules.length,
      v0Facts: v0FactCount,
      schemaOrgFactsAdded,
      wordNetFactsAdded,
      duplicateFactsDropped: mergedFacts.duplicateCount,
      v0LexiconEntries: v0LexCount,
      schemaOrgLexiconAdded,
      wordNetLexiconAdded,
      duplicateLexiconDropped: mergedLexicon.duplicateCount,
      filteredDomainFactsDropped:
        input.schemaOrg.stats.filteredOutFacts +
        input.wordNet.stats.filteredOutFacts +
        schemaFactsClean.droppedCount +
        wordNetFactsClean.droppedCount,
      filteredDomainLexiconDropped:
        input.schemaOrg.stats.filteredOutLexiconEntries +
        input.wordNet.stats.filteredOutLexiconEntries +
        schemaLexClean.droppedEntries +
        wordNetLexClean.droppedEntries,
      filteredDomainPhrasesDropped:
        input.schemaOrg.stats.filteredOutLexiconPhrases +
        input.wordNet.stats.filteredOutLexiconPhrases +
        schemaLexClean.droppedPhrases +
        wordNetLexClean.droppedPhrases,
      verifierErrors,
      verifierWarnings
    }
  };
}
