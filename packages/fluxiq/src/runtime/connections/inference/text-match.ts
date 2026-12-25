import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  SymbolicObservation,
  TruthValue
} from "@fluxiq/contracts/connections";
import { analyzeText } from "../grounding/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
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
  readonly normalizedSpace: string;
  readonly lemmaText: string;
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
  readonly sourceObsId: string;
};

type GroupedNodeText = {
  readonly nodeId: string;
  readonly attribute: string;
  readonly terms: ReadonlySet<string>;
  readonly candidateTerms: readonly string[];
  readonly primarySource: string;
};

type NodeTextIndex = {
  readonly workingMemory: WorkingMemoryState;
  textTokensByNode: Map<string, SymbolicObservation[]> | undefined;
  readonly entriesByNode: Map<string, readonly NodeTextEntry[]>;
  allEntries: readonly NodeTextEntry[] | undefined;
  groupedByNode: Map<string, GroupedNodeText> | undefined;
  groupedByNodeAttr: Map<string, GroupedNodeText> | undefined;
};

const nodeTextIndexCache = new WeakMap<WorkingMemoryState, NodeTextIndex>();
const equivalentAdjacencyCache = new WeakMap<
  CompiledKnowledgeBase,
  ReadonlyMap<string, ReadonlySet<string>>
>();

function getEquivalentAdjacency(
  kb: CompiledKnowledgeBase
): ReadonlyMap<string, ReadonlySet<string>> {
  const cached = equivalentAdjacencyCache.get(kb);
  if (cached !== undefined) return cached;

  const mutable = new Map<string, Set<string>>();
  const addSymmetricEdge = (left: string, right: string): void => {
    if (left.length === 0 || right.length === 0 || left === right) return;
    let leftNeighbors = mutable.get(left);
    if (leftNeighbors === undefined) {
      leftNeighbors = new Set<string>();
      mutable.set(left, leftNeighbors);
    }
    leftNeighbors.add(right);
    let rightNeighbors = mutable.get(right);
    if (rightNeighbors === undefined) {
      rightNeighbors = new Set<string>();
      mutable.set(right, rightNeighbors);
    }
    rightNeighbors.add(left);
  };

  const facts = kb.factsByPredicate.get("equivalent_to");
  if (facts !== undefined) {
    for (const fact of facts) {
      if ((fact.truth ?? "true") !== "true") continue;
      const arg0 = fact.args[0];
      const arg1 = fact.args[1];
      if (
        arg0?.kind !== "literal" ||
        typeof arg0.value !== "string" ||
        arg1?.kind !== "literal" ||
        typeof arg1.value !== "string"
      ) {
        continue;
      }
      const left = arg0.value.trim().toLowerCase();
      const right = arg1.value.trim().toLowerCase();
      if (left.length === 0 || right.length === 0 || left === right) continue;
      addSymmetricEdge(left, right);
      const leftAnalyzed = analyzeText(left);
      const rightAnalyzed = analyzeText(right);
      const leftLemma = leftAnalyzed.lemmas.length === 1 ? leftAnalyzed.lemmas[0] : undefined;
      const rightLemma = rightAnalyzed.lemmas.length === 1 ? rightAnalyzed.lemmas[0] : undefined;
      if (leftLemma !== undefined) addSymmetricEdge(leftLemma, right);
      if (rightLemma !== undefined) addSymmetricEdge(left, rightLemma);
      if (leftLemma !== undefined && rightLemma !== undefined) addSymmetricEdge(leftLemma, rightLemma);
    }
  }

  equivalentAdjacencyCache.set(kb, mutable);
  return mutable;
}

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

function isWordCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 128 && code !== 160)
  );
}

function normalizeQuerySeparators(raw: string): string {
  return raw.replace(/%20/gi, " ").replace(/[_-]+/g, " ");
}

function collapseSeparators(raw: string): string {
  return raw.replace(/%20/gi, " ").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Normalizes a context string or query by lowercasing, turning `%20`, `_`, `-`, `/`, `+` into spaces, and collapsing whitespace. */
export function normalizeContextText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/%20/g, " ")
    .replace(/[_/\-+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function contextValueMatches(contextValue: string, query: string): boolean {
  const normVal = normalizeContextText(contextValue);
  const normQuery = normalizeContextText(query);
  if (normQuery.length === 0) {
    return contextValue.toLowerCase().includes(query.toLowerCase());
  }

  const firstIsWord = isWordCode(normQuery.charCodeAt(0));
  const lastIsWord = isWordCode(normQuery.charCodeAt(normQuery.length - 1));
  let cursor = 0;
  while (cursor <= normVal.length - normQuery.length) {
    const idx = normVal.indexOf(normQuery, cursor);
    if (idx === -1) return false;
    const leftOk = !firstIsWord || idx === 0 || !isWordCode(normVal.charCodeAt(idx - 1));
    const end = idx + normQuery.length;
    const rightOk = !lastIsWord || end === normVal.length || !isWordCode(normVal.charCodeAt(end));
    if (leftOk && rightOk) return true;
    cursor = idx + 1;
  }
  return false;
}

function getNodeTextIndex(workingMemory: WorkingMemoryState): NodeTextIndex {
  const existing = nodeTextIndexCache.get(workingMemory);
  if (existing !== undefined) return existing;
  const index: NodeTextIndex = {
    workingMemory,
    textTokensByNode: undefined,
    entriesByNode: new Map(),
    allEntries: undefined,
    groupedByNode: undefined,
    groupedByNodeAttr: undefined
  };
  nodeTextIndexCache.set(workingMemory, index);
  return index;
}

function getTextTokensForNode(index: NodeTextIndex, nodeId: string): readonly SymbolicObservation[] {
  if (index.textTokensByNode === undefined) {
    const map = new Map<string, SymbolicObservation[]>();
    const obsList = index.workingMemory.observationsByPredicate.get("text_tokens") ?? [];
    for (const obs of obsList) {
      const nodeArg = obs.args[0];
      if (nodeArg?.kind !== "nodeId") continue;
      const list = map.get(nodeArg.nodeId);
      if (list !== undefined) {
        list.push(obs);
      } else {
        map.set(nodeArg.nodeId, [obs]);
      }
    }
    index.textTokensByNode = map;
  }
  return index.textTokensByNode.get(nodeId) ?? [];
}

function getEntriesForNode(index: NodeTextIndex, nodeId: string): readonly NodeTextEntry[] {
  const cached = index.entriesByNode.get(nodeId);
  if (cached !== undefined) return cached;

  const entries: NodeTextEntry[] = [];
  const seenKey = new Set<string>();

  for (const obs of getTextTokensForNode(index, nodeId)) {
    const attrArg = obs.args[1];
    const normArg = obs.args[2];
    const lemmaArg = obs.args[3];
    if (
      attrArg?.kind !== "literal" ||
      typeof attrArg.value !== "string" ||
      normArg?.kind !== "literal" ||
      typeof normArg.value !== "string" ||
      lemmaArg?.kind !== "literal" ||
      typeof lemmaArg.value !== "string"
    ) {
      continue;
    }

    const dedupeKey = `${attrArg.value}::${normArg.value}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    const normalizedSpace = collapseSeparators(normArg.value);
    const tokens = normalizedSpace.split(/[^a-z0-9]+/).filter((part) => part.length > 0);
    const lemmas = lemmaArg.value.split(/\s+/).filter((part) => part.length > 0);
    entries.push({
      nodeId,
      attribute: attrArg.value,
      normalized: normArg.value,
      normalizedSpace,
      lemmaText: lemmas.join(" "),
      tokens,
      lemmas,
      sourceObsId: obs.id
    });
  }

  const snapshot = index.workingMemory.nodes.get(nodeId);
  if (snapshot !== undefined) {
    for (const attr of Object.keys(snapshot.attributes).sort(compareCodeUnits)) {
      const raw = snapshot.attributes[attr];
      if (typeof raw !== "string" || raw.length === 0) continue;
      const analyzed = analyzeText(raw.replace(/%20/gi, " "));
      if (analyzed.tokens.length === 0) continue;
      const dedupeKey = `${attr}::${analyzed.normalized}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);
      entries.push({
        nodeId,
        attribute: attr,
        normalized: analyzed.normalized,
        normalizedSpace: collapseSeparators(analyzed.normalized),
        lemmaText: analyzed.lemmas.join(" "),
        tokens: analyzed.tokens,
        lemmas: analyzed.lemmas,
        sourceObsId: `attr:${nodeId}:${attr}`
      });
    }
  }

  index.entriesByNode.set(nodeId, entries);
  return entries;
}

function getAllNodeTextEntries(index: NodeTextIndex): readonly NodeTextEntry[] {
  if (index.allEntries !== undefined) return index.allEntries;
  const all: NodeTextEntry[] = [];
  const nodeIds = new Set<string>(index.workingMemory.nodes.keys());
  if (index.textTokensByNode === undefined) {
    const obsList = index.workingMemory.observationsByPredicate.get("text_tokens") ?? [];
    for (const obs of obsList) {
      const nodeArg = obs.args[0];
      if (nodeArg?.kind === "nodeId") nodeIds.add(nodeArg.nodeId);
    }
  } else {
    for (const nodeId of index.textTokensByNode.keys()) nodeIds.add(nodeId);
  }
  for (const nodeId of [...nodeIds].sort(compareCodeUnits)) {
    for (const entry of getEntriesForNode(index, nodeId)) {
      all.push(entry);
    }
  }
  index.allEntries = all;
  return all;
}

function buildGroupedBuckets(entries: readonly NodeTextEntry[], byAttr: boolean): Map<string, GroupedNodeText> {
  const mutable = new Map<string, { nodeId: string; attribute: string; terms: Set<string>; primarySource: string }>();
  for (const entry of entries) {
    const key = byAttr ? `${entry.nodeId}\u0000${entry.attribute}` : entry.nodeId;
    let bucket = mutable.get(key);
    if (bucket === undefined) {
      bucket = {
        nodeId: entry.nodeId,
        attribute: entry.attribute,
        terms: new Set<string>(),
        primarySource: entry.sourceObsId
      };
      mutable.set(key, bucket);
    }
    for (const token of entry.tokens) bucket.terms.add(token);
    for (const lemma of entry.lemmas) bucket.terms.add(lemma);
  }
  const finalized = new Map<string, GroupedNodeText>();
  for (const key of [...mutable.keys()].sort(compareCodeUnits)) {
    const bucket = mutable.get(key);
    if (bucket === undefined) continue;
    finalized.set(key, {
      nodeId: bucket.nodeId,
      attribute: bucket.attribute,
      terms: bucket.terms,
      candidateTerms: [...bucket.terms],
      primarySource: bucket.primarySource
    });
  }
  return finalized;
}

function collectGroupedEntries(
  workingMemory: WorkingMemoryState,
  nodeFilter: string | undefined,
  attrFilter: string | undefined,
  hasAttrArg: boolean
): readonly GroupedNodeText[] {
  const index = getNodeTextIndex(workingMemory);
  if (nodeFilter !== undefined) {
    const nodeEntries = getEntriesForNode(index, nodeFilter);
    const filtered =
      attrFilter !== undefined
        ? nodeEntries.filter((entry) => entry.attribute === attrFilter)
        : nodeEntries;
    return filtered.length === 0 ? [] : [...buildGroupedBuckets(filtered, hasAttrArg).values()];
  }

  if (hasAttrArg) {
    if (index.groupedByNodeAttr === undefined) {
      index.groupedByNodeAttr = buildGroupedBuckets(getAllNodeTextEntries(index), true);
    }
    if (attrFilter === undefined) return [...index.groupedByNodeAttr.values()];
    const out: GroupedNodeText[] = [];
    for (const bucket of index.groupedByNodeAttr.values()) {
      if (bucket.attribute === attrFilter) out.push(bucket);
    }
    return out;
  }

  if (attrFilter !== undefined) {
    const filtered = getAllNodeTextEntries(index).filter((entry) => entry.attribute === attrFilter);
    return filtered.length === 0 ? [] : [...buildGroupedBuckets(filtered, false).values()];
  }

  if (index.groupedByNode === undefined) {
    index.groupedByNode = buildGroupedBuckets(getAllNodeTextEntries(index), false);
  }
  return [...index.groupedByNode.values()];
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

  const analyzedQuery = analyzeText(normalizeQuerySeparators(queryTerm.value));
  if (analyzedQuery.normalized.length === 0) return [];
  const queryLemmaPhrase = analyzedQuery.lemmas.join(" ");

  const nodeFilter = nodeTerm.kind === "nodeId" ? nodeTerm.nodeId : undefined;
  const attrFilter =
    attrTerm !== undefined && attrTerm.kind === "literal" && typeof attrTerm.value === "string"
      ? attrTerm.value
      : undefined;

  const index = getNodeTextIndex(context.workingMemory);
  const entries =
    nodeFilter !== undefined ? getEntriesForNode(index, nodeFilter) : getAllNodeTextEntries(index);
  const results: BuiltinAssertion[] = [];
  const emitted = new Set<string>();

  for (const entry of entries) {
    if (attrFilter !== undefined && entry.attribute !== attrFilter) continue;
    const matched =
      entry.normalizedSpace.includes(analyzedQuery.normalized) ||
      entry.lemmaText.includes(queryLemmaPhrase);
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

/** Resolves read-only `matches_query(nodeId, [attribute,] query)` with separator normalization and taxonomy subtype support. */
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

  const analyzedQuery = analyzeText(normalizeQuerySeparators(queryTerm.value));
  if (analyzedQuery.lemmas.length === 0) return [];

  const nodeFilter = nodeTerm.kind === "nodeId" ? nodeTerm.nodeId : undefined;
  const attrFilter =
    attrTerm !== undefined && attrTerm.kind === "literal" && typeof attrTerm.value === "string"
      ? attrTerm.value
      : undefined;

  const grouped = collectGroupedEntries(context.workingMemory, nodeFilter, attrFilter, hasAttrArg);
  if (grouped.length === 0) return [];

  const subtypeMemo = new Map<string, boolean>();
  const checkSubtype = (child: string, ancestor: string): boolean => {
    const memoKey = `${child}\u0000${ancestor}`;
    const cached = subtypeMemo.get(memoKey);
    if (cached !== undefined) return cached;
    const matched = context.kb.isSubtypeOf(child, ancestor);
    subtypeMemo.set(memoKey, matched);
    return matched;
  };
  const equivMap = getEquivalentAdjacency(context.kb);
  const hasEquivalentTerm = (terms: ReadonlySet<string>, queryToken: string): boolean => {
    const neighbors = equivMap.get(queryToken);
    if (neighbors === undefined) return false;
    for (const candidate of neighbors) {
      if (terms.has(candidate)) return true;
    }
    return false;
  };

  const results: BuiltinAssertion[] = [];
  for (const bucket of grouped) {
    const allMatched = analyzedQuery.lemmas.every((queryLemma, idx) => {
      const rawToken = analyzedQuery.tokens[idx] ?? queryLemma;
      if (bucket.terms.has(queryLemma) || bucket.terms.has(rawToken)) {
        return true;
      }
      if (
        equivMap.size > 0 &&
        (hasEquivalentTerm(bucket.terms, queryLemma) || hasEquivalentTerm(bucket.terms, rawToken))
      ) {
        return true;
      }
      return bucket.candidateTerms.some(
        (nodeToken) => checkSubtype(nodeToken, queryLemma) || checkSubtype(nodeToken, rawToken)
      );
    });
    if (!allMatched) continue;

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
      id: bucket.primarySource,
      atom: groundedAtom,
      truth: "true",
      matchStrength: 1,
      derivationStep: buildObservationStep(
        `drv_mq_${bucket.primarySource}`,
        bucket.primarySource,
        groundedAtom,
        "true"
      )
    });
  }

  return results;
}

/** Resolves read-only `context_matches(key, query)` over normalized `workingMemory.context[key]`. */
export function resolveContextMatches(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.predicate !== "context_matches" || atom.args.length !== 2) return [];
  const keyTerm = atom.args[0];
  const queryTerm = atom.args[1];
  if (keyTerm === undefined || queryTerm === undefined) return [];
  if (queryTerm.kind !== "literal" || typeof queryTerm.value !== "string") return [];
  if (queryTerm.value.trim().length === 0) return [];

  const { context: viewContext } = context.workingMemory;
  const keys =
    keyTerm.kind === "literal" && typeof keyTerm.value === "string"
      ? Object.hasOwn(viewContext, keyTerm.value)
        ? [keyTerm.value]
        : []
      : keyTerm.kind === "variable"
        ? Object.keys(viewContext).sort(compareCodeUnits)
        : [];

  const results: BuiltinAssertion[] = [];
  for (const key of keys) {
    const rawValue = viewContext[key];
    if (typeof rawValue !== "string") continue;
    const truth: TruthValue = contextValueMatches(rawValue, queryTerm.value) ? "true" : "false";
    const sourceId = `context_matches:${key}:${queryTerm.value}`;
    const groundedAtom: FactAtom = {
      predicate: "context_matches",
      args: [literalTerm(key), queryTerm]
    };
    results.push({
      id: sourceId,
      atom: groundedAtom,
      truth,
      ...(truth === "true" ? { matchStrength: 1 } : {}),
      derivationStep: buildObservationStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
    });
  }
  return results;
}
