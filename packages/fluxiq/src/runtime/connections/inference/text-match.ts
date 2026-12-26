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

type ParsedTextTerms = {
  readonly normalized: string;
  readonly normalizedSpace: string;
  readonly lemmaText: string;
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
  readonly terms: ReadonlySet<string>;
  readonly candidateTerms: readonly string[];
};

type NodeTextEntry = ParsedTextTerms & {
  readonly nodeId: string;
  readonly attribute: string;
  readonly sourceObsId: string;
};

type GroupedNodeText = {
  readonly order: number;
  readonly nodeId: string;
  readonly attribute: string;
  readonly terms: ReadonlySet<string>;
  readonly candidateTerms: readonly string[];
  readonly primarySource: string;
};

type GroupedBucketIndex = {
  readonly buckets: readonly GroupedNodeText[];
  readonly tokenToBuckets: ReadonlyMap<string, readonly GroupedNodeText[]>;
};

type CachedMatchesQueryResult = {
  readonly all: readonly BuiltinAssertion[];
  readonly byNode: ReadonlyMap<string, readonly BuiltinAssertion[]>;
};

type NodeTextIndex = {
  readonly nodes: WorkingMemoryState["nodes"];
  readonly observationsByPredicate: WorkingMemoryState["observationsByPredicate"];
  textTokensByNode: Map<string, SymbolicObservation[]> | undefined;
  readonly entriesByNode: Map<string, readonly NodeTextEntry[]>;
  allEntries: readonly NodeTextEntry[] | undefined;
  groupedByNode: GroupedBucketIndex | undefined;
  groupedByNodeAttr: GroupedBucketIndex | undefined;
  uniqueCandidateTerms: readonly string[] | undefined;
  readonly uniqueTermsByAttr: Map<string, readonly string[]>;
  readonly analyzedTextCache: Map<string, ParsedTextTerms | null>;
  readonly parsedObsCache: Map<string, ParsedTextTerms>;
  readonly matchesQueryCache: WeakMap<
    CompiledKnowledgeBase,
    Map<string, CachedMatchesQueryResult>
  >;
};

const EMPTY_ASSERTIONS: readonly BuiltinAssertion[] = Object.freeze([]);
const SMALL_CANDIDATE_INTERSECT_THRESHOLD = 64;

const nodeTextIndexCache = new WeakMap<
  WorkingMemoryState["nodes"],
  WeakMap<WorkingMemoryState["observationsByPredicate"], NodeTextIndex>
>();
const kbSubtypeCache = new WeakMap<CompiledKnowledgeBase, Map<string, boolean>>();
const equivalentAdjacencyCache = new WeakMap<
  CompiledKnowledgeBase,
  ReadonlyMap<string, ReadonlySet<string>>
>();

function getKbSubtypeMemo(kb: CompiledKnowledgeBase): Map<string, boolean> {
  let memo = kbSubtypeCache.get(kb);
  if (memo === undefined) {
    memo = new Map<string, boolean>();
    kbSubtypeCache.set(kb, memo);
  }
  return memo;
}

function isSubtypeCached(
  kb: CompiledKnowledgeBase,
  memo: Map<string, boolean>,
  child: string,
  ancestor: string
): boolean {
  const key = `${child}\u0000${ancestor}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  const matched = kb.isSubtypeOf(child, ancestor);
  memo.set(key, matched);
  return matched;
}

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
  let byObs = nodeTextIndexCache.get(workingMemory.nodes);
  if (byObs === undefined) {
    byObs = new WeakMap();
    nodeTextIndexCache.set(workingMemory.nodes, byObs);
  }
  const existing = byObs.get(workingMemory.observationsByPredicate);
  if (existing !== undefined) return existing;
  const index: NodeTextIndex = {
    nodes: workingMemory.nodes,
    observationsByPredicate: workingMemory.observationsByPredicate,
    textTokensByNode: undefined,
    entriesByNode: new Map(),
    allEntries: undefined,
    groupedByNode: undefined,
    groupedByNodeAttr: undefined,
    uniqueCandidateTerms: undefined,
    uniqueTermsByAttr: new Map(),
    analyzedTextCache: new Map(),
    parsedObsCache: new Map(),
    matchesQueryCache: new WeakMap()
  };
  byObs.set(workingMemory.observationsByPredicate, index);
  return index;
}

function getTextTokensForNode(index: NodeTextIndex, nodeId: string): readonly SymbolicObservation[] {
  if (index.textTokensByNode === undefined) {
    const map = new Map<string, SymbolicObservation[]>();
    const obsList = index.observationsByPredicate.get("text_tokens") ?? [];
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

function buildParsedTerms(
  normalized: string,
  normalizedSpace: string,
  tokens: readonly string[],
  lemmas: readonly string[]
): ParsedTextTerms {
  const terms = new Set<string>(tokens);
  for (const lemma of lemmas) terms.add(lemma);
  return {
    normalized,
    normalizedSpace,
    lemmaText: lemmas.join(" "),
    tokens,
    lemmas,
    terms,
    candidateTerms: [...terms]
  };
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

    const obsKey = `${normArg.value}\u0000${lemmaArg.value}`;
    let parsed = index.parsedObsCache.get(obsKey);
    if (parsed === undefined) {
      const normalizedSpace = collapseSeparators(normArg.value);
      const tokens = normalizedSpace.split(/[^a-z0-9]+/).filter((part) => part.length > 0);
      const lemmas = lemmaArg.value.split(/\s+/).filter((part) => part.length > 0);
      parsed = buildParsedTerms(normArg.value, normalizedSpace, tokens, lemmas);
      index.parsedObsCache.set(obsKey, parsed);
    }
    entries.push({
      nodeId,
      attribute: attrArg.value,
      ...parsed,
      sourceObsId: obs.id
    });
  }

  const snapshot = index.nodes.get(nodeId);
  if (snapshot !== undefined) {
    for (const attr of Object.keys(snapshot.attributes).sort(compareCodeUnits)) {
      const raw = snapshot.attributes[attr];
      if (typeof raw !== "string" || raw.length === 0) continue;
      let parsed = index.analyzedTextCache.get(raw);
      if (parsed === undefined) {
        const analyzed = analyzeText(raw.includes("%") ? raw.replace(/%20/gi, " ") : raw);
        parsed =
          analyzed.tokens.length === 0
            ? null
            : buildParsedTerms(
                analyzed.normalized,
                collapseSeparators(analyzed.normalized),
                analyzed.tokens,
                analyzed.lemmas
              );
        index.analyzedTextCache.set(raw, parsed);
      }
      if (parsed === null) continue;
      const dedupeKey = `${attr}::${parsed.normalized}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);
      entries.push({
        nodeId,
        attribute: attr,
        ...parsed,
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
  const nodeIds = new Set<string>(index.nodes.keys());
  if (index.textTokensByNode === undefined) {
    const obsList = index.observationsByPredicate.get("text_tokens") ?? [];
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

function buildGroupedBucketIndex(
  entries: readonly NodeTextEntry[],
  byAttr: boolean
): GroupedBucketIndex {
  type RawBucket = {
    nodeId: string;
    attribute: string;
    terms: ReadonlySet<string>;
    mutableTerms: Set<string> | undefined;
    candidateTerms: readonly string[] | undefined;
    primarySource: string;
  };
  const mutable = new Map<string, RawBucket>();
  for (const entry of entries) {
    const key = byAttr ? `${entry.nodeId}\u0000${entry.attribute}` : entry.nodeId;
    const bucket = mutable.get(key);
    if (bucket === undefined) {
      mutable.set(key, {
        nodeId: entry.nodeId,
        attribute: entry.attribute,
        terms: entry.terms,
        mutableTerms: undefined,
        candidateTerms: entry.candidateTerms,
        primarySource: entry.sourceObsId
      });
      continue;
    }
    if (bucket.mutableTerms === undefined) {
      bucket.mutableTerms = new Set<string>(bucket.terms);
      bucket.terms = bucket.mutableTerms;
      bucket.candidateTerms = undefined;
    }
    for (const term of entry.candidateTerms) bucket.mutableTerms.add(term);
  }
  const buckets: GroupedNodeText[] = [];
  const tokenToBuckets = new Map<string, GroupedNodeText[]>();
  let order = 0;
  for (const key of [...mutable.keys()].sort(compareCodeUnits)) {
    const raw = mutable.get(key);
    if (raw === undefined) continue;
    const candidateTerms = raw.candidateTerms ?? [...raw.terms];
    const bucket: GroupedNodeText = {
      order,
      nodeId: raw.nodeId,
      attribute: raw.attribute,
      terms: raw.terms,
      candidateTerms,
      primarySource: raw.primarySource
    };
    order += 1;
    buckets.push(bucket);
    for (const term of candidateTerms) {
      const list = tokenToBuckets.get(term);
      if (list !== undefined) list.push(bucket);
      else tokenToBuckets.set(term, [bucket]);
    }
  }
  return { buckets, tokenToBuckets };
}

function getGroupedBucketIndex(index: NodeTextIndex, hasAttrArg: boolean): GroupedBucketIndex {
  const existing = hasAttrArg ? index.groupedByNodeAttr : index.groupedByNode;
  if (existing !== undefined) return existing;
  const built = buildGroupedBucketIndex(getAllNodeTextEntries(index), hasAttrArg);
  if (hasAttrArg) index.groupedByNodeAttr = built;
  else index.groupedByNode = built;
  if (index.uniqueCandidateTerms === undefined) {
    index.uniqueCandidateTerms = [...built.tokenToBuckets.keys()];
  }
  return built;
}

function getUniqueTermsForAttr(
  index: NodeTextIndex,
  grouped: GroupedBucketIndex,
  attrFilter: string | undefined
): readonly string[] {
  if (attrFilter === undefined) {
    index.uniqueCandidateTerms ??= [...grouped.tokenToBuckets.keys()];
    return index.uniqueCandidateTerms;
  }
  const cached = index.uniqueTermsByAttr.get(attrFilter);
  if (cached !== undefined) return cached;
  const termSet = new Set<string>();
  for (const bucket of grouped.buckets) {
    if (bucket.attribute === attrFilter) {
      for (const term of bucket.candidateTerms) termSet.add(term);
    }
  }
  const list = [...termSet];
  index.uniqueTermsByAttr.set(attrFilter, list);
  return list;
}

function collectMatchingBucketsForToken(
  queryLemma: string, rawToken: string, candidateTerms: readonly string[],
  tokenToBuckets: ReadonlyMap<string, readonly GroupedNodeText[]>,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>,
  kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>, attrFilter: string | undefined
): Set<GroupedNodeText> {
  const matched = new Set<GroupedNodeText>();
  const equivLemma = equivMap.size > 0 ? equivMap.get(queryLemma) : undefined;
  const equivRaw = equivMap.size > 0 && rawToken !== queryLemma ? equivMap.get(rawToken) : undefined;

  for (const term of candidateTerms) {
    const isMatch =
      term === queryLemma || term === rawToken ||
      (equivLemma !== undefined && equivLemma.has(term)) ||
      (equivRaw !== undefined && equivRaw.has(term)) ||
      isSubtypeCached(kb, subtypeMemo, term, queryLemma) ||
      (rawToken !== queryLemma && isSubtypeCached(kb, subtypeMemo, term, rawToken));
    if (!isMatch) continue;
    const list = tokenToBuckets.get(term);
    if (list === undefined) continue;
    for (const bucket of list) {
      if (attrFilter === undefined || bucket.attribute === attrFilter) matched.add(bucket);
    }
  }
  return matched;
}

function bucketMatchesQueryToken(
  bucket: GroupedNodeText, queryLemma: string, rawToken: string,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>,
  kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>
): boolean {
  if (bucket.terms.has(queryLemma) || bucket.terms.has(rawToken)) return true;
  if (equivMap.size > 0) {
    const equivLemma = equivMap.get(queryLemma);
    if (equivLemma !== undefined) {
      for (const c of equivLemma) if (bucket.terms.has(c)) return true;
    }
    if (rawToken !== queryLemma) {
      const equivRaw = equivMap.get(rawToken);
      if (equivRaw !== undefined) {
        for (const c of equivRaw) if (bucket.terms.has(c)) return true;
      }
    }
  }
  for (const nodeToken of bucket.candidateTerms) {
    if (
      isSubtypeCached(kb, subtypeMemo, nodeToken, queryLemma) ||
      (rawToken !== queryLemma && isSubtypeCached(kb, subtypeMemo, nodeToken, rawToken))
    ) return true;
  }
  return false;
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

  const index = getNodeTextIndex(context.workingMemory);
  let kbCache = index.matchesQueryCache.get(context.kb);
  if (kbCache === undefined) {
    kbCache = new Map<string, CachedMatchesQueryResult>();
    index.matchesQueryCache.set(context.kb, kbCache);
  }
  const cacheKey = `${hasAttrArg ? "1" : "0"}\u0000${attrFilter !== undefined ? `1:${attrFilter}` : "0"}\u0000${queryTerm.value}`;
  const cached = kbCache.get(cacheKey);
  if (cached !== undefined) {
    return nodeFilter !== undefined ? (cached.byNode.get(nodeFilter) ?? EMPTY_ASSERTIONS) : cached.all;
  }

  const grouped = getGroupedBucketIndex(index, hasAttrArg);
  if (grouped.buckets.length === 0) {
    const emptyResult: CachedMatchesQueryResult = { all: EMPTY_ASSERTIONS, byNode: new Map() };
    kbCache.set(cacheKey, emptyResult);
    return EMPTY_ASSERTIONS;
  }

  const subtypeMemo = getKbSubtypeMemo(context.kb);
  const equivMap = getEquivalentAdjacency(context.kb);
  const candidateTerms = getUniqueTermsForAttr(index, grouped, attrFilter);

  let matchedSet: Set<GroupedNodeText> | undefined;
  for (let idx = 0; idx < analyzedQuery.lemmas.length; idx += 1) {
    const queryLemma = analyzedQuery.lemmas[idx]!;
    const rawToken = analyzedQuery.tokens[idx] ?? queryLemma;
    if (matchedSet === undefined) {
      matchedSet = collectMatchingBucketsForToken(
        queryLemma, rawToken, candidateTerms, grouped.tokenToBuckets, equivMap, context.kb, subtypeMemo, attrFilter
      );
    } else if (matchedSet.size <= SMALL_CANDIDATE_INTERSECT_THRESHOLD) {
      const next = new Set<GroupedNodeText>();
      for (const bucket of matchedSet) {
        if (bucketMatchesQueryToken(bucket, queryLemma, rawToken, equivMap, context.kb, subtypeMemo)) next.add(bucket);
      }
      matchedSet = next;
    } else {
      const tokenMatches = collectMatchingBucketsForToken(
        queryLemma, rawToken, candidateTerms, grouped.tokenToBuckets, equivMap, context.kb, subtypeMemo, attrFilter
      );
      const next = new Set<GroupedNodeText>();
      const [smaller, larger] = matchedSet.size <= tokenMatches.size ? [matchedSet, tokenMatches] : [tokenMatches, matchedSet];
      for (const bucket of smaller) if (larger.has(bucket)) next.add(bucket);
      matchedSet = next;
    }
    if (matchedSet.size === 0) break;
  }

  if (matchedSet === undefined || matchedSet.size === 0) {
    const emptyResult: CachedMatchesQueryResult = { all: EMPTY_ASSERTIONS, byNode: new Map() };
    kbCache.set(cacheKey, emptyResult);
    return EMPTY_ASSERTIONS;
  }

  const matchedBuckets = [...matchedSet].sort((a, b) => a.order - b.order);
  const canonicalQueryTerm = literalTerm(queryTerm.value);
  const all: BuiltinAssertion[] = [];
  const byNode = new Map<string, BuiltinAssertion[]>();

  for (const bucket of matchedBuckets) {
    const groundedAtom: FactAtom = hasAttrArg
      ? {
          predicate: "matches_query",
          args: [nodeIdTerm(bucket.nodeId), literalTerm(bucket.attribute), canonicalQueryTerm]
        }
      : {
          predicate: "matches_query",
          args: [nodeIdTerm(bucket.nodeId), canonicalQueryTerm]
        };

    const assertion: BuiltinAssertion = {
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
    };
    all.push(assertion);
    const nodeList = byNode.get(bucket.nodeId);
    if (nodeList !== undefined) nodeList.push(assertion);
    else byNode.set(bucket.nodeId, [assertion]);
  }

  const computed: CachedMatchesQueryResult = { all, byNode };
  kbCache.set(cacheKey, computed);
  return nodeFilter !== undefined ? (byNode.get(nodeFilter) ?? EMPTY_ASSERTIONS) : all;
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
