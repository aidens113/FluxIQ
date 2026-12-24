import {
  conceptLexiconEntrySchema,
  knowledgeFactSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  FactRule,
  KnowledgeFact,
  KnowledgeLayer
} from "../../../packages/contracts/src/connections.ts";
import { GLOBAL_L1_RULES } from "../../../packages/fluxiq/src/runtime/connections/index.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon
} from "../dataset-assembly/index.ts";
import {
  UI_WORKFLOW_LEXICON_SPECS,
  UI_WORKFLOW_RELATIONS
} from "./ui-workflow-lexicon.ts";
import { buildUniversalL1Rules } from "./universal-l1-rules.ts";

export const UI_WORKFLOW_SOURCE = "fluxiq-ui-workflow-pack" as const;
export const UI_WORKFLOW_LICENSE = "Apache-2.0" as const;

export type UiWorkflowPackOptions = {
  readonly layer?: KnowledgeLayer;
};

export type UiWorkflowPackResult = {
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly facts: readonly KnowledgeFact[];
  readonly rules: readonly FactRule[];
  readonly allGlobalRules: readonly FactRule[];
  readonly stats: {
    readonly lexiconEntries: number;
    readonly factsCount: number;
    readonly extraRulesCount: number;
    readonly totalGlobalRulesCount: number;
  };
};

/**
 * Builds the expanded domain-neutral UI/workflow/state/negation lexicon (~164 concepts),
 * semantic workflow relations, and 34 stratified universal L1 `FactRule`s extending `GLOBAL_L1_RULES`.
 */
export function buildUiWorkflowPack(
  options: UiWorkflowPackOptions = {}
): UiWorkflowPackResult {
  const layer = options.layer ?? "l1_global";

  const rawLexicon: ConceptLexiconEntry[] = [];
  const rawFacts: KnowledgeFact[] = [];
  const seenFactIds = new Set<string>();

  for (const [concept, polarity, partOfSpeech, surfaceForms, negates] of UI_WORKFLOW_LEXICON_SPECS) {
    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.ui.lex.${concept}`,
        concept,
        surfaceForms: [...surfaceForms],
        polarity,
        partOfSpeech,
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 0.95,
        ...(negates !== undefined && negates.length > 0 ? { negatesConcepts: [...negates] } : {}),
        source: UI_WORKFLOW_SOURCE,
        license: UI_WORKFLOW_LICENSE
      })
    );

    if (negates !== undefined) {
      for (const target of negates) {
        const id = `l1.ui.negates.${concept}.${target}`;
        if (seenFactIds.has(id)) continue;
        seenFactIds.add(id);
        rawFacts.push(
          knowledgeFactSchema.parse({
            id,
            predicate: "negates",
            args: [
              { kind: "literal", value: concept },
              { kind: "literal", value: target }
            ],
            layer,
            evidenceGrade: "promoted",
            source: UI_WORKFLOW_SOURCE,
            license: UI_WORKFLOW_LICENSE
          })
        );
      }
    }
  }

  for (const [predicate, subject, object] of UI_WORKFLOW_RELATIONS) {
    const id = `l1.ui.${predicate}.${subject}.${object}`;
    if (seenFactIds.has(id)) continue;
    seenFactIds.add(id);
    rawFacts.push(
      knowledgeFactSchema.parse({
        id,
        predicate,
        args: [
          { kind: "literal", value: subject },
          { kind: "literal", value: object }
        ],
        layer,
        evidenceGrade: "promoted",
        source: UI_WORKFLOW_SOURCE,
        license: UI_WORKFLOW_LICENSE
      })
    );
  }

  const cleanLexicon = filterDomainNeutralLexicon(rawLexicon);
  const cleanFacts = filterDomainNeutralFacts(rawFacts);
  const rules = buildUniversalL1Rules(layer);
  const allGlobalRules: readonly FactRule[] = [...GLOBAL_L1_RULES, ...rules];

  return {
    lexicon: cleanLexicon.kept,
    facts: cleanFacts.kept,
    rules,
    allGlobalRules,
    stats: {
      lexiconEntries: cleanLexicon.kept.length,
      factsCount: cleanFacts.kept.length,
      extraRulesCount: rules.length,
      totalGlobalRulesCount: allGlobalRules.length
    }
  };
}
