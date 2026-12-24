import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { analyzeText } from "../grounding/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { UnificationContext } from "./types.ts";

/** One concrete assertion candidate surfaced by a built-in read-only matcher. */
export type BuiltinAssertion = {
  readonly id: string;
  readonly atom: FactAtom;
  readonly truth: TruthValue;
  readonly derivationStep: DerivationStep;
  readonly matchStrength?: number;
};

type NodeTextEntry = {
  readonly nodeId: string;
  readonly attribute: string;
  readonly normalized: string;
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
  readonly sourceObsId: string;
};

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function nodeIdTerm(nodeId: string): FactTerm {
  return { kind: "nodeId", nodeId };
}

function buildObservationStep(
  id: string,
  sourceId: string,
  atom: FactAtom,
  truth: TruthValue
): DerivationStep {
  return {
    id,
    kind: "observation",
    sourceId,
    atom,
    truth,
    evidenceGrade: "observed_fact"
  };
}

function collectNodeTextEntries(
  context: UnificationContext,
  nodeFilter: string | undefined,
  attributeFilter: string | undefined
): readonly NodeTextEntry[] {
  const entries: NodeTextEntry[] = [];
  const seenKey = new Set<string>();

  const textObs = context.workingMemory.observationsByPredicate.get("text_tokens") ?? [];
  for (const obs of textObs) {
    const nodeArg = obs.args[0];
    const attrArg = obs.args[1];
    const normArg = obs.args[2];
    const lemmaArg = obs.args[3];
    if (
      nodeArg?.kind !== "nodeId" ||
      attrArg?.kind !== "literal" ||
      typeof attrArg.value !== "string" ||
      normArg?.kind !== "literal" ||
      typeof normArg.value !== "string" ||
      lemmaArg?.kind !== "literal" ||
      typeof lemmaArg.value !== "string"
    ) {
      continue;
    }
    if (nodeFilter !== undefined && nodeArg.nodeId !== nodeFilter) continue;
    if (attributeFilter !== undefined && attrArg.value !== attributeFilter) continue;

    const dedupeKey = `${nodeArg.nodeId}::${attrArg.value}::${normArg.value}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    entries.push({
      nodeId: nodeArg.nodeId,
      attribute: attrArg.value,
      normalized: normArg.value,
      tokens: normArg.value.split(/[^a-z0-9]+/).filter((part) => part.length > 0),
      lemmas: lemmaArg.value.split(/\s+/).filter((part) => part.length > 0),
      sourceObsId: obs.id
    });
  }

  const nodeIds =
    nodeFilter !== undefined
      ? context.workingMemory.nodes.has(nodeFilter)
        ? [nodeFilter]
        : []
      : [...context.workingMemory.nodes.keys()].sort(compareCodeUnits);

  for (const nodeId of nodeIds) {
    const snapshot = context.workingMemory.nodes.get(nodeId);
    if (snapshot === undefined) continue;
    for (const attr of Object.keys(snapshot.attributes).sort(compareCodeUnits)) {
      if (attributeFilter !== undefined && attr !== attributeFilter) continue;
      const raw = snapshot.attributes[attr];
      if (typeof raw !== "string" || raw.length === 0) continue;
      const analyzed = analyzeText(raw);
      if (analyzed.tokens.length === 0) continue;
      const dedupeKey = `${nodeId}::${attr}::${analyzed.normalized}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);
      entries.push({
        nodeId,
        attribute: attr,
        normalized: analyzed.normalized,
        tokens: analyzed.tokens,
        lemmas: analyzed.lemmas,
        sourceObsId: `attr:${nodeId}:${attr}`
      });
    }
  }

  return entries;
}

/** Resolves read-only `text_contains(nodeId, [attribute,] needle)` predicate assertions. */
export function resolveTextContains(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  const hasAttrArg = atom.args.length === 3;
  if (atom.args.length !== 2 && !hasAttrArg) return [];

  const nodeTerm = atom.args[0];
  const attrTerm = hasAttrArg ? atom.args[1] : undefined;
  const queryTerm = hasAttrArg ? atom.args[2] : atom.args[1];
  if (nodeTerm === undefined || queryTerm === undefined) return [];
  if (queryTerm.kind !== "literal" || typeof queryTerm.value !== "string") return [];

  const analyzedQuery = analyzeText(queryTerm.value);
  if (analyzedQuery.normalized.length === 0) return [];
  const queryLemmaPhrase = analyzedQuery.lemmas.join(" ");

  const nodeFilter = nodeTerm.kind === "nodeId" ? nodeTerm.nodeId : undefined;
  const attrFilter =
    attrTerm !== undefined && attrTerm.kind === "literal" && typeof attrTerm.value === "string"
      ? attrTerm.value
      : undefined;

  const entries = collectNodeTextEntries(context, nodeFilter, attrFilter);
  const results: BuiltinAssertion[] = [];
  const emitted = new Set<string>();

  for (const entry of entries) {
    const lemmaText = entry.lemmas.join(" ");
    const matched =
      entry.normalized.includes(analyzedQuery.normalized) || lemmaText.includes(queryLemmaPhrase);
    if (!matched) continue;

    const dedupeKey = hasAttrArg ? `${entry.nodeId}::${entry.attribute}` : entry.nodeId;
    if (emitted.has(dedupeKey)) continue;
    emitted.add(dedupeKey);

    const groundedAtom: FactAtom = hasAttrArg
      ? {
          predicate: "text_contains",
          args: [nodeIdTerm(entry.nodeId), literalTerm(entry.attribute), queryTerm]
        }
      : {
          predicate: "text_contains",
          args: [nodeIdTerm(entry.nodeId), queryTerm]
        };

    results.push({
      id: entry.sourceObsId,
      atom: groundedAtom,
      truth: "true",
      matchStrength: 1,
      derivationStep: buildObservationStep(
        `drv_tc_${entry.sourceObsId}`,
        entry.sourceObsId,
        groundedAtom,
        "true"
      )
    });
  }

  return results;
}

/** Resolves read-only `matches_query(nodeId, [attribute,] query)` with taxonomy subtype support. */
export function resolveMatchesQuery(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  const hasAttrArg = atom.args.length === 3;
  if (atom.args.length !== 2 && !hasAttrArg) return [];

  const nodeTerm = atom.args[0];
  const attrTerm = hasAttrArg ? atom.args[1] : undefined;
  const queryTerm = hasAttrArg ? atom.args[2] : atom.args[1];
  if (nodeTerm === undefined || queryTerm === undefined) return [];
  if (queryTerm.kind !== "literal" || typeof queryTerm.value !== "string") return [];

  const analyzedQuery = analyzeText(queryTerm.value);
  if (analyzedQuery.lemmas.length === 0) return [];

  const nodeFilter = nodeTerm.kind === "nodeId" ? nodeTerm.nodeId : undefined;
  const attrFilter =
    attrTerm !== undefined && attrTerm.kind === "literal" && typeof attrTerm.value === "string"
      ? attrTerm.value
      : undefined;

  const entries = collectNodeTextEntries(context, nodeFilter, attrFilter);
  const grouped = new Map<
    string,
    { nodeId: string; attribute: string; terms: Set<string>; sourceIds: string[] }
  >();

  for (const entry of entries) {
    const key = hasAttrArg ? `${entry.nodeId}::${entry.attribute}` : entry.nodeId;
    let bucket = grouped.get(key);
    if (bucket === undefined) {
      bucket = {
        nodeId: entry.nodeId,
        attribute: entry.attribute,
        terms: new Set<string>(),
        sourceIds: []
      };
      grouped.set(key, bucket);
    }
    for (const token of entry.tokens) bucket.terms.add(token);
    for (const lemma of entry.lemmas) bucket.terms.add(lemma);
    bucket.sourceIds.push(entry.sourceObsId);
  }

  const results: BuiltinAssertion[] = [];
  for (const key of [...grouped.keys()].sort(compareCodeUnits)) {
    const bucket = grouped.get(key);
    if (bucket === undefined) continue;

    const candidateTerms = [...bucket.terms];
    const allMatched = analyzedQuery.lemmas.every((queryLemma, idx) => {
      const rawToken = analyzedQuery.tokens[idx] ?? queryLemma;
      if (bucket.terms.has(queryLemma) || bucket.terms.has(rawToken)) {
        return true;
      }
      return candidateTerms.some(
        (nodeToken) =>
          context.kb.isSubtypeOf(nodeToken, queryLemma) ||
          context.kb.isSubtypeOf(nodeToken, rawToken)
      );
    });
    if (!allMatched) continue;

    const primarySource = bucket.sourceIds[0] ?? `query:${bucket.nodeId}`;
    const groundedAtom: FactAtom = hasAttrArg
      ? {
          predicate: "matches_query",
          args: [nodeIdTerm(bucket.nodeId), literalTerm(bucket.attribute), queryTerm]
        }
      : {
          predicate: "matches_query",
          args: [nodeIdTerm(bucket.nodeId), queryTerm]
        };

    results.push({
      id: primarySource,
      atom: groundedAtom,
      truth: "true",
      matchStrength: 1,
      derivationStep: buildObservationStep(
        `drv_mq_${primarySource}`,
        primarySource,
        groundedAtom,
        "true"
      )
    });
  }

  return results;
}
