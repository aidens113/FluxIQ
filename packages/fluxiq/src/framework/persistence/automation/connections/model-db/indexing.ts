import type {
  ConceptLexiconEntry,
  ConnectionRule,
  FactAtom,
  FactTerm,
  KnowledgeFact,
  KnowledgeLayer
} from "@fluxiq/contracts/connections";
import {
  lemmatizeTokens,
  normalizeText,
  tokenizeText
} from "../../../../../runtime/connections/grounding/index.ts";
import { RULE_TRIGGER_KIND, type RuleTriggerKindCode } from "./schema.ts";

const LAYER_PRECEDENCE_WEIGHT: Readonly<Record<KnowledgeLayer, number>> = {
  l1_global: 1,
  l2_environment: 2,
  l2_5_workspace: 3,
  l3_task: 4
};

/** Returns numeric layer precedence weight (`L3 > L2.5 > L2 > L1`). */
export function getLayerPrecedenceWeight(layer: KnowledgeLayer): number {
  return LAYER_PRECEDENCE_WEIGHT[layer];
}

/** Compares two layers so higher-precedence layers sort first (`L3 > L2.5 > L2 > L1`). */
export function compareLayerPrecedenceDesc(left: KnowledgeLayer, right: KnowledgeLayer): number {
  return LAYER_PRECEDENCE_WEIGHT[right] - LAYER_PRECEDENCE_WEIGHT[left];
}

/** Lexicographic code-unit string comparison for deterministic ordering. */
export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function extractTermSymbol(term: FactTerm | undefined): string | undefined {
  if (term === undefined) return undefined;
  if (term.kind === "literal" && typeof term.value === "string") {
    return term.value;
  }
  if (term.kind === "nodeId") {
    return term.nodeId;
  }
  return undefined;
}

/** Extracts indexed `(predicate, arg0, arg1)` symbol strings from a `KnowledgeFact`. */
export function extractFactIndexKeys(fact: KnowledgeFact): {
  readonly predicate: string;
  readonly arg0?: string;
  readonly arg1?: string;
} {
  const arg0 = extractTermSymbol(fact.args[0]);
  const arg1 = extractTermSymbol(fact.args[1]);
  return {
    predicate: fact.predicate,
    ...(arg0 !== undefined ? { arg0 } : {}),
    ...(arg1 !== undefined ? { arg1 } : {})
  };
}

export interface IndexedLexiconToken {
  readonly token: string;
  readonly isPhrase: 0 | 1;
}

function addSurfaceTokenVariants(
  surface: string,
  target: Map<string, 0 | 1>
): void {
  const normalized = normalizeText(surface);
  if (normalized.length === 0) return;

  const tokens = tokenizeText(normalized);
  if (tokens.length === 0) return;

  const lemmas = lemmatizeTokens(tokens);
  if (tokens.length === 1) {
    const word = tokens[0];
    const lemma = lemmas[0];
    if (word !== undefined) target.set(word, 0);
    if (lemma !== undefined) target.set(lemma, 0);
    if (normalized !== word) target.set(normalized, 0);
    return;
  }

  const tokenPhrase = tokens.join(" ");
  const lemmaPhrase = lemmas.join(" ");
  target.set(tokenPhrase, 1);
  target.set(lemmaPhrase, 1);
  if (normalized !== tokenPhrase) {
    target.set(normalized, 1);
  }
}

/** Extracts normalized word and phrase token index keys for a `ConceptLexiconEntry`. */
export function extractLexiconTokenKeys(
  entry: ConceptLexiconEntry
): readonly IndexedLexiconToken[] {
  const seen = new Map<string, 0 | 1>();
  for (const surface of entry.surfaceForms) {
    addSurfaceTokenVariants(surface, seen);
  }
  for (const synonym of entry.synonyms ?? []) {
    addSurfaceTokenVariants(synonym, seen);
  }
  const result: IndexedLexiconToken[] = [];
  for (const [token, isPhrase] of seen.entries()) {
    result.push({ token, isPhrase });
  }
  return result;
}

/** Expands caller query tokens into normalized and lemmatized token/phrase candidates. */
export function expandQueryLexiconTokens(tokens: readonly string[]): readonly string[] {
  const expanded = new Set<string>();
  for (const raw of tokens) {
    const normalized = normalizeText(raw);
    if (normalized.length === 0) continue;
    expanded.add(normalized);
    const parts = tokenizeText(normalized);
    if (parts.length === 0) continue;
    const lemmas = lemmatizeTokens(parts);
    expanded.add(parts.join(" "));
    expanded.add(lemmas.join(" "));
  }
  return [...expanded];
}

export interface IndexedRuleTrigger {
  readonly triggerKind: RuleTriggerKindCode;
  readonly symbol: string;
}

function collectAtomTriggers(
  atom: FactAtom,
  seen: Set<string>,
  output: IndexedRuleTrigger[]
): void {
  const predKey = `${String(RULE_TRIGGER_KIND.predicate)}:${atom.predicate}`;
  if (!seen.has(predKey)) {
    seen.add(predKey);
    output.push({ triggerKind: RULE_TRIGGER_KIND.predicate, symbol: atom.predicate });
  }
  for (const arg of atom.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0) {
      const conceptKey = `${String(RULE_TRIGGER_KIND.concept)}:${arg.value}`;
      if (!seen.has(conceptKey)) {
        seen.add(conceptKey);
        output.push({ triggerKind: RULE_TRIGGER_KIND.concept, symbol: arg.value });
      }
    }
  }
}

function addActionTrigger(
  action: string,
  seen: Set<string>,
  output: IndexedRuleTrigger[]
): void {
  const key = `${String(RULE_TRIGGER_KIND.action)}:${action}`;
  if (!seen.has(key)) {
    seen.add(key);
    output.push({ triggerKind: RULE_TRIGGER_KIND.action, symbol: action });
  }
}

/** Extracts all action, predicate, and concept triggers from a `ConnectionRule` for indexed lookup. */
export function extractRuleTriggers(rule: ConnectionRule): readonly IndexedRuleTrigger[] {
  const seen = new Set<string>();
  const triggers: IndexedRuleTrigger[] = [];

  for (const clause of rule.when) {
    collectAtomTriggers(clause.atom, seen, triggers);
  }

  if (rule.kind === "fact") {
    collectAtomTriggers(rule.assert, seen, triggers);
    return triggers;
  }

  if (rule.kind === "transition") {
    addActionTrigger(rule.do.action, seen, triggers);
    for (const expectation of rule.expect) {
      if (expectation.kind === "fact") {
        collectAtomTriggers(expectation.atom, seen, triggers);
      } else if (expectation.kind === "node_added" && expectation.nodePattern !== undefined) {
        collectAtomTriggers(expectation.nodePattern, seen, triggers);
      }
    }
    return triggers;
  }

  collectAtomTriggers(rule.goal, seen, triggers);
  for (const step of rule.steps) {
    if (step.kind === "action") {
      addActionTrigger(step.action.action, seen, triggers);
    } else {
      collectAtomTriggers(step.goal, seen, triggers);
    }
  }
  for (const clause of rule.verify) {
    collectAtomTriggers(clause.atom, seen, triggers);
  }
  return triggers;
}
