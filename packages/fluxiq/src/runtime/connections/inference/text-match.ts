import type { DerivationStep, FactAtom, FactTerm, SymbolicObservation, TruthValue } from "@fluxiq/contracts/connections";
import { analyzeText } from "../grounding/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import { isPureAddressString, MAX_PROSE_GROUNDING_CHARS, type WorkingMemoryState } from "../working-memory/index.ts";
import type { UnificationContext } from "./types.ts";

/** One concrete assertion candidate surfaced by a built-in read-only matcher. */
export type BuiltinAssertion = {
  readonly id: string; readonly atom: FactAtom; readonly truth: TruthValue;
  readonly derivationStep: DerivationStep; readonly matchStrength?: number;
};

type ParsedTextTerms = {
  readonly normalized: string; readonly normalizedSpace: string; readonly lemmaText: string;
  readonly tokens: readonly string[]; readonly lemmas: readonly string[];
  readonly terms: ReadonlySet<string>; readonly candidateTerms: readonly string[];
};

type NodeTextEntry = {
  readonly nodeId: string; readonly attribute: string; readonly parsed: ParsedTextTerms; readonly sourceObsId: string;
};

type GroupedNodeText = {
  readonly order: number; readonly nodeId: string; readonly attribute: string;
  readonly terms: ReadonlySet<string>; readonly candidateTerms: readonly string[]; readonly primarySource: string;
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
  textTokensByAttr: Map<string, SymbolicObservation[]> | undefined;
  readonly entriesByNode: Map<string, readonly NodeTextEntry[]>;
  readonly entriesByAttr: Map<string, readonly NodeTextEntry[]>;
  allEntries: readonly NodeTextEntry[] | undefined;
  groupedByNode: GroupedBucketIndex | undefined;
  groupedByNodeAttr: GroupedBucketIndex | undefined;
  readonly groupedBySingleAttr: Map<string, GroupedBucketIndex>;
  readonly analyzedTextCache: Map<string, ParsedTextTerms | null>;
  readonly structuralTokenCache: Map<string, ParsedTextTerms>;
  readonly parsedObsCache: Map<string, ParsedTextTerms>;
  readonly matchesQueryCache: WeakMap<CompiledKnowledgeBase, Map<string, CachedMatchesQueryResult>>;
};

const EMPTY_ASSERTIONS: readonly BuiltinAssertion[] = Object.freeze([]);
const SMALL_CANDIDATE_INTERSECT_THRESHOLD = 64;
const SIMPLE_ALNUM_SPACE_RE = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
const ALNUM_TOKEN_RE = /[a-z0-9]+/g;
const SIMPLE_STRUCTURAL_WORD_RE = /^[A-Za-z0-9]+$/;
const STRUCTURAL_IDENTIFIER_ATTRS = new Set<string>(["kind", "layer"]);

const nodeTextIndexCache = new WeakMap<WorkingMemoryState["nodes"], WeakMap<WorkingMemoryState["observationsByPredicate"], NodeTextIndex>>();
const kbSubtypeCache = new WeakMap<CompiledKnowledgeBase, Map<string, boolean>>();
const equivalentAdjacencyCache = new WeakMap<CompiledKnowledgeBase, ReadonlyMap<string, ReadonlySet<string>>>();

function getKbSubtypeMemo(kb: CompiledKnowledgeBase): Map<string, boolean> {
  let memo = kbSubtypeCache.get(kb);
  if (memo === undefined) {
    memo = new Map<string, boolean>();
    kbSubtypeCache.set(kb, memo);
  }
  return memo;
}

function isSubtypeCached(kb: CompiledKnowledgeBase, memo: Map<string, boolean>, child: string, ancestor: string): boolean {
  const key = `${child}\u0000${ancestor}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  const matched = kb.isSubtypeOf(child, ancestor);
  memo.set(key, matched);
  return matched;
}

function getEquivalentAdjacency(kb: CompiledKnowledgeBase): ReadonlyMap<string, ReadonlySet<string>> {
  const cached = equivalentAdjacencyCache.get(kb);
  if (cached !== undefined) return cached;

  const mutable = new Map<string, Set<string>>();
  const addHalf = (a: string, b: string): void => {
    const set = mutable.get(a);
    if (set !== undefined) set.add(b);
    else mutable.set(a, new Set<string>([b]));
  };
  const addSymmetricEdge = (left: string, right: string): void => {
    if (left.length === 0 || right.length === 0 || left === right) return;
    addHalf(left, right);
    addHalf(right, left);
  };

  const facts = kb.factsByPredicate.get("equivalent_to");
  if (facts !== undefined) {
    for (const fact of facts) {
      if ((fact.truth ?? "true") !== "true") continue;
      const [arg0, arg1] = fact.args;
      if (arg0?.kind !== "literal" || typeof arg0.value !== "string" || arg1?.kind !== "literal" || typeof arg1.value !== "string") {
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

function buildObservationStep(id: string, sourceId: string, atom: FactAtom, truth: TruthValue): DerivationStep {
  return { id, kind: "observation", sourceId, atom, truth, evidenceGrade: "observed_fact" };
}

function isWordCode(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 128 && code !== 160);
}

function normalizeQuerySeparators(raw: string): string {
  return raw.replace(/%20/gi, " ").replace(/[_-]+/g, " ");
}

function collapseSeparators(raw: string): string {
  return raw.replace(/%20/gi, " ").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function collapseSeparatorsFast(raw: string): string {
  if (!raw.includes("-") && !raw.includes("_") && !raw.includes("%") && !raw.includes("  ") && !raw.includes("\t") && !raw.includes("\n") && !raw.includes("\r")) {
    return raw.trim();
  }
  return collapseSeparators(raw);
}

function isSortedCodeUnits(values: readonly string[]): boolean {
  for (let i = 1; i < values.length; i += 1) {
    if (values[i - 1]! > values[i]!) return false;
  }
  return true;
}

function getSortedAttrNames(attrs: Readonly<Record<string, unknown>>): string[] {
  const keys = Object.keys(attrs);
  if (keys.length > 1 && !isSortedCodeUnits(keys)) keys.sort(compareCodeUnits);
  return keys;
}

function isPureAddressValue(raw: string): boolean {
  let start = 0;
  let end = raw.length;
  while (start < end && raw.charCodeAt(start) <= 32) start += 1;
  while (end > start && raw.charCodeAt(end - 1) <= 32) end -= 1;
  if (start === end) return false;
  const first = raw.charCodeAt(start);
  if (first !== 47 && first !== 104 && first !== 72 && first !== 109 && first !== 77 && first !== 106 && first !== 74) {
    return false;
  }
  return isPureAddressString(start === 0 && end === raw.length ? raw : raw.slice(start, end));
}

/** Normalizes a context string or query by lowercasing, turning `%20`, `_`, `-`, `/`, `+` into spaces, and collapsing whitespace. */
export function normalizeContextText(raw: string): string {
  return raw.toLowerCase().replace(/%20/g, " ").replace(/[_/\-+]+/g, " ").replace(/\s+/g, " ").trim();
}

function contextValueMatches(contextValue: string, query: string): boolean {
  const normVal = normalizeContextText(contextValue);
  const normQuery = normalizeContextText(query);
  if (normQuery.length === 0) return contextValue.toLowerCase().includes(query.toLowerCase());
  const firstIsWord = isWordCode(normQuery.charCodeAt(0));
  const lastIsWord = isWordCode(normQuery.charCodeAt(normQuery.length - 1));
  for (let cursor = 0; cursor <= normVal.length - normQuery.length; ) {
    const idx = normVal.indexOf(normQuery, cursor);
    if (idx === -1) return false;
    const end = idx + normQuery.length;
    if ((!firstIsWord || idx === 0 || !isWordCode(normVal.charCodeAt(idx - 1))) && (!lastIsWord || end === normVal.length || !isWordCode(normVal.charCodeAt(end)))) {
      return true;
    }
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
    nodes: workingMemory.nodes, observationsByPredicate: workingMemory.observationsByPredicate,
    textTokensByNode: undefined, textTokensByAttr: undefined,
    entriesByNode: new Map(), entriesByAttr: new Map(), allEntries: undefined,
    groupedByNode: undefined, groupedByNodeAttr: undefined, groupedBySingleAttr: new Map(),
    analyzedTextCache: new Map(), structuralTokenCache: new Map(), parsedObsCache: new Map(),
    matchesQueryCache: new WeakMap()
  };
  byObs.set(workingMemory.observationsByPredicate, index);
  return index;
}

function indexTextTokensBy(
  observationsByPredicate: WorkingMemoryState["observationsByPredicate"],
  extractKey: (obs: SymbolicObservation) => string | undefined
): Map<string, SymbolicObservation[]> {
  const map = new Map<string, SymbolicObservation[]>();
  const obsList = observationsByPredicate.get("text_tokens");
  if (obsList !== undefined) {
    for (let i = 0; i < obsList.length; i += 1) {
      const obs = obsList[i]!;
      const key = extractKey(obs);
      if (key === undefined) continue;
      const list = map.get(key);
      if (list !== undefined) list.push(obs);
      else map.set(key, [obs]);
    }
  }
  return map;
}

function ensureTextTokensByNode(index: NodeTextIndex): Map<string, SymbolicObservation[]> {
  index.textTokensByNode ??= indexTextTokensBy(
    index.observationsByPredicate,
    (obs) => (obs.args[0]?.kind === "nodeId" ? obs.args[0].nodeId : undefined)
  );
  return index.textTokensByNode;
}

function ensureTextTokensByAttr(index: NodeTextIndex): Map<string, SymbolicObservation[]> {
  index.textTokensByAttr ??= indexTextTokensBy(
    index.observationsByPredicate,
    (obs) => (obs.args[1]?.kind === "literal" && typeof obs.args[1].value === "string" ? obs.args[1].value : undefined)
  );
  return index.textTokensByAttr;
}

function buildParsedTerms(
  normalized: string, normalizedSpace: string, tokens: readonly string[], lemmas: readonly string[], prebuiltLemmaText?: string
): ParsedTextTerms {
  const terms = new Set<string>(tokens);
  const uniqueTokens = terms.size === tokens.length;
  for (let i = 0; i < lemmas.length; i += 1) terms.add(lemmas[i]!);
  return {
    normalized, normalizedSpace, lemmaText: prebuiltLemmaText ?? lemmas.join(" "),
    tokens, lemmas, terms, candidateTerms: uniqueTokens && terms.size === tokens.length ? tokens : [...terms]
  };
}

function parseObsTextTerms(norm: string, lemmaStr: string): ParsedTextTerms {
  const normalizedSpace = collapseSeparatorsFast(norm);
  const trimmedLemma = lemmaStr.trim();
  if (normalizedSpace === trimmedLemma && SIMPLE_ALNUM_SPACE_RE.test(normalizedSpace)) {
    const tokens = normalizedSpace.includes(" ") ? normalizedSpace.split(" ") : [normalizedSpace];
    const terms = new Set<string>(tokens);
    return { normalized: norm, normalizedSpace, lemmaText: trimmedLemma, tokens, lemmas: tokens, terms, candidateTerms: terms.size === tokens.length ? tokens : [...terms] };
  }
  const tokens = normalizedSpace.length === 0 ? [] : (normalizedSpace.match(ALNUM_TOKEN_RE) ?? []);
  const simpleLemma = trimmedLemma.length > 0 && !trimmedLemma.includes("  ") && !trimmedLemma.includes("\t") && !trimmedLemma.includes("\n");
  const lemmas = trimmedLemma.length === 0 ? [] : simpleLemma ? trimmedLemma.split(" ") : trimmedLemma.split(/\s+/).filter((p) => p.length > 0);
  return buildParsedTerms(norm, normalizedSpace, tokens, lemmas, simpleLemma ? trimmedLemma : undefined);
}

function analyzeRawText(index: NodeTextIndex, raw: string, capProse: boolean): ParsedTextTerms | null {
  const source = capProse && raw.length > MAX_PROSE_GROUNDING_CHARS ? raw.slice(0, MAX_PROSE_GROUNDING_CHARS) : raw;
  const cached = index.analyzedTextCache.get(source);
  if (cached !== undefined) return cached;
  const analyzed = analyzeText(source.includes("%") ? source.replace(/%20/gi, " ") : source);
  const parsed = analyzed.tokens.length === 0
    ? null
    : buildParsedTerms(analyzed.normalized, collapseSeparatorsFast(analyzed.normalized), analyzed.tokens, analyzed.lemmas);
  index.analyzedTextCache.set(source, parsed);
  return parsed;
}

function analyzeAttributeText(index: NodeTextIndex, attr: string, raw: string): ParsedTextTerms | null {
  if (STRUCTURAL_IDENTIFIER_ATTRS.has(attr) && SIMPLE_STRUCTURAL_WORD_RE.test(raw)) {
    const token = raw.toLowerCase();
    let parsed = index.structuralTokenCache.get(token);
    if (parsed === undefined) {
      const tokens = [token];
      parsed = { normalized: token, normalizedSpace: token, lemmaText: token, tokens, lemmas: tokens, terms: new Set<string>(tokens), candidateTerms: tokens };
      index.structuralTokenCache.set(token, parsed);
    }
    return parsed;
  }
  return analyzeRawText(index, raw, true);
}

function hasDuplicateEntry(entries: readonly NodeTextEntry[], attr: string, normalized: string): boolean {
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i]!.attribute === attr && entries[i]!.parsed.normalized === normalized) return true;
  }
  return false;
}

function getParsedObs(index: NodeTextIndex, norm: string, lemmaStr: string): ParsedTextTerms {
  const obsKey = `${norm}\u0000${lemmaStr}`;
  let parsed = index.parsedObsCache.get(obsKey);
  if (parsed === undefined) {
    parsed = parseObsTextTerms(norm, lemmaStr);
    index.parsedObsCache.set(obsKey, parsed);
  }
  return parsed;
}

function getEntriesForNode(index: NodeTextIndex, nodeId: string): readonly NodeTextEntry[] {
  const cached = index.entriesByNode.get(nodeId);
  if (cached !== undefined) return cached;

  const entries: NodeTextEntry[] = [];
  const obsList = ensureTextTokensByNode(index).get(nodeId);
  let firstSeenAttr: string | undefined;
  let seenAttrs: Set<string> | undefined;

  if (obsList !== undefined) {
    for (let i = 0; i < obsList.length; i += 1) {
      const obs = obsList[i]!;
      const [, attrArg, normArg, lemmaArg] = obs.args;
      if (
        attrArg?.kind !== "literal" || typeof attrArg.value !== "string" ||
        normArg?.kind !== "literal" || typeof normArg.value !== "string" ||
        lemmaArg?.kind !== "literal" || typeof lemmaArg.value !== "string"
      ) continue;

      const attr = attrArg.value;
      const norm = normArg.value;
      const seenAttrBefore = firstSeenAttr === attr || (seenAttrs !== undefined && seenAttrs.has(attr));
      if (seenAttrBefore && hasDuplicateEntry(entries, attr, norm)) continue;

      if (firstSeenAttr === undefined) firstSeenAttr = attr;
      else if (firstSeenAttr !== attr) {
        if (seenAttrs === undefined) seenAttrs = new Set<string>([firstSeenAttr, attr]);
        else seenAttrs.add(attr);
      }

      entries.push({ nodeId, attribute: attr, parsed: getParsedObs(index, norm, lemmaArg.value), sourceObsId: obs.id });
    }
  }

  const snapshot = index.nodes.get(nodeId);
  if (snapshot !== undefined) {
    const attrs = snapshot.attributes;
    const attrNames = getSortedAttrNames(attrs);
    for (let i = 0; i < attrNames.length; i += 1) {
      const attr = attrNames[i]!;
      const raw = attrs[attr];
      if (typeof raw !== "string" || raw.length === 0) continue;

      const hasObsForAttr = firstSeenAttr === attr || (seenAttrs !== undefined && seenAttrs.has(attr));
      if ((hasObsForAttr && !raw.includes("%")) || isPureAddressValue(raw)) continue;

      const parsed = analyzeAttributeText(index, attr, raw);
      if (parsed === null || (hasObsForAttr && hasDuplicateEntry(entries, attr, parsed.normalized))) continue;
      entries.push({ nodeId, attribute: attr, parsed, sourceObsId: `attr:${nodeId}:${attr}` });
    }
  }

  index.entriesByNode.set(nodeId, entries);
  return entries;
}

function getAddressEntryForNodeAttr(index: NodeTextIndex, nodeId: string, attr: string): NodeTextEntry | null {
  const raw = index.nodes.get(nodeId)?.attributes[attr];
  if (typeof raw !== "string" || raw.length === 0 || !isPureAddressValue(raw)) return null;
  const parsed = analyzeRawText(index, raw, false);
  return parsed === null ? null : { nodeId, attribute: attr, parsed, sourceObsId: `attr:${nodeId}:${attr}` };
}

function getEntriesForAttr(index: NodeTextIndex, attrFilter: string): readonly NodeTextEntry[] {
  const cached = index.entriesByAttr.get(attrFilter);
  if (cached !== undefined) return cached;

  const entries: NodeTextEntry[] = [];
  const firstNormByNode = new Map<string, string>();
  let extraNodeNorms: Set<string> | undefined;
  const obsList = ensureTextTokensByAttr(index).get(attrFilter);

  if (obsList !== undefined) {
    for (let i = 0; i < obsList.length; i += 1) {
      const obs = obsList[i]!;
      const [nodeArg, , normArg, lemmaArg] = obs.args;
      if (
        nodeArg?.kind !== "nodeId" ||
        normArg?.kind !== "literal" || typeof normArg.value !== "string" ||
        lemmaArg?.kind !== "literal" || typeof lemmaArg.value !== "string"
      ) continue;
      const nodeId = nodeArg.nodeId;
      const norm = normArg.value;
      const prevNorm = firstNormByNode.get(nodeId);
      if (prevNorm === undefined) {
        firstNormByNode.set(nodeId, norm);
      } else if (prevNorm === norm) {
        continue;
      } else {
        const key = `${nodeId}\u0000${norm}`;
        if (extraNodeNorms === undefined) extraNodeNorms = new Set<string>([key]);
        else if (extraNodeNorms.has(key)) continue;
        else extraNodeNorms.add(key);
      }
      entries.push({ nodeId, attribute: attrFilter, parsed: getParsedObs(index, norm, lemmaArg.value), sourceObsId: obs.id });
    }
  }

  for (const [nodeId, snapshot] of index.nodes) {
    const raw = snapshot.attributes[attrFilter];
    if (typeof raw !== "string" || raw.length === 0) continue;
    const prevNorm = firstNormByNode.get(nodeId);
    if (prevNorm !== undefined && !raw.includes("%")) continue;
    const parsed = isPureAddressValue(raw)
      ? analyzeRawText(index, raw, false)
      : analyzeAttributeText(index, attrFilter, raw);
    if (parsed === null) continue;
    if (prevNorm !== undefined && (prevNorm === parsed.normalized || extraNodeNorms?.has(`${nodeId}\u0000${parsed.normalized}`))) {
      continue;
    }
    entries.push({ nodeId, attribute: attrFilter, parsed, sourceObsId: `attr:${nodeId}:${attrFilter}` });
  }

  for (let i = 1; i < entries.length; i += 1) {
    if (entries[i - 1]!.nodeId > entries[i]!.nodeId) {
      entries.sort((a, b) => compareCodeUnits(a.nodeId, b.nodeId));
      break;
    }
  }
  index.entriesByAttr.set(attrFilter, entries);
  return entries;
}

function getAllNodeTextEntries(index: NodeTextIndex): readonly NodeTextEntry[] {
  if (index.allEntries !== undefined) return index.allEntries;
  const textTokensByNode = ensureTextTokensByNode(index);
  const nodeIds: string[] = [];
  for (const nodeId of index.nodes.keys()) nodeIds.push(nodeId);
  if (textTokensByNode.size > 0) {
    for (const nodeId of textTokensByNode.keys()) if (!index.nodes.has(nodeId)) nodeIds.push(nodeId);
  }
  if (nodeIds.length > 1 && !isSortedCodeUnits(nodeIds)) nodeIds.sort(compareCodeUnits);
  const all: NodeTextEntry[] = [];
  for (let i = 0; i < nodeIds.length; i += 1) {
    const entries = getEntriesForNode(index, nodeIds[i]!);
    for (let j = 0; j < entries.length; j += 1) all.push(entries[j]!);
  }
  index.allEntries = all;
  return all;
}

function buildGroupedBucketIndex(entries: readonly NodeTextEntry[], byAttr: boolean): GroupedBucketIndex {
  const buckets: GroupedNodeText[] = [];
  const tokenToBuckets = new Map<string, GroupedNodeText[]>();
  const len = entries.length;
  if (len === 0) return { buckets, tokenToBuckets };

  let order = 0;
  const emitSlice = (list: readonly NodeTextEntry[], start: number, end: number): void => {
    const first = list[start]!;
    let terms = first.parsed.terms;
    let candidateTerms = first.parsed.candidateTerms;
    if (end > start + 1) {
      const merged = new Set<string>(terms);
      const mergedList = candidateTerms.slice();
      for (let j = start + 1; j < end; j += 1) {
        const nextTerms = list[j]!.parsed.candidateTerms;
        for (let k = 0; k < nextTerms.length; k += 1) {
          const t = nextTerms[k]!;
          if (merged.has(t)) continue;
          merged.add(t);
          mergedList.push(t);
        }
      }
      terms = merged;
      candidateTerms = mergedList;
    }
    const bucket: GroupedNodeText = {
      order, nodeId: first.nodeId, attribute: first.attribute, terms, candidateTerms, primarySource: first.sourceObsId
    };
    order += 1;
    buckets.push(bucket);
    for (let i = 0; i < candidateTerms.length; i += 1) {
      const term = candidateTerms[i]!;
      const target = tokenToBuckets.get(term);
      if (target !== undefined) target.push(bucket);
      else tokenToBuckets.set(term, [bucket]);
    }
  };

  let idx = 0;
  while (idx < len) {
    const nodeId = entries[idx]!.nodeId;
    let groupEnd = idx + 1;
    while (groupEnd < len && entries[groupEnd]!.nodeId === nodeId) groupEnd += 1;

    if (!byAttr || groupEnd === idx + 1) {
      emitSlice(entries, idx, groupEnd);
    } else {
      let sorted = true;
      for (let j = idx + 1; j < groupEnd && sorted; j += 1) {
        if (entries[j - 1]!.attribute > entries[j]!.attribute) sorted = false;
      }
      const slice = sorted ? entries : entries.slice(idx, groupEnd).sort((a, b) => compareCodeUnits(a.attribute, b.attribute));
      for (let s = sorted ? idx : 0, sliceEnd = sorted ? groupEnd : slice.length; s < sliceEnd; ) {
        const attr = slice[s]!.attribute;
        let attrEnd = s + 1;
        while (attrEnd < sliceEnd && slice[attrEnd]!.attribute === attr) attrEnd += 1;
        emitSlice(slice, s, attrEnd);
        s = attrEnd;
      }
    }
    idx = groupEnd;
  }

  return { buckets, tokenToBuckets };
}

function getGroupedBucketIndexForAttr(index: NodeTextIndex, attrFilter: string): GroupedBucketIndex {
  const cached = index.groupedBySingleAttr.get(attrFilter);
  if (cached !== undefined) return cached;
  const built = buildGroupedBucketIndex(getEntriesForAttr(index, attrFilter), true);
  index.groupedBySingleAttr.set(attrFilter, built);
  return built;
}

function getGroupedBucketIndex(index: NodeTextIndex, hasAttrArg: boolean): GroupedBucketIndex {
  const existing = hasAttrArg ? index.groupedByNodeAttr : index.groupedByNode;
  if (existing !== undefined) return existing;
  const built = buildGroupedBucketIndex(getAllNodeTextEntries(index), hasAttrArg);
  if (hasAttrArg) index.groupedByNodeAttr = built;
  else index.groupedByNode = built;
  return built;
}

function collectMatchingBucketsForToken(
  queryLemma: string, rawToken: string,
  tokenToBuckets: ReadonlyMap<string, readonly GroupedNodeText[]>,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>,
  kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>
): Set<GroupedNodeText> {
  const matched = new Set<GroupedNodeText>();
  const addTermBuckets = (term: string): void => {
    const list = tokenToBuckets.get(term);
    if (list === undefined) return;
    for (let i = 0; i < list.length; i += 1) matched.add(list[i]!);
  };

  addTermBuckets(queryLemma);
  if (rawToken !== queryLemma) addTermBuckets(rawToken);

  if (equivMap.size > 0) {
    const equivLemma = equivMap.get(queryLemma);
    if (equivLemma !== undefined) for (const eq of equivLemma) addTermBuckets(eq);
    if (rawToken !== queryLemma) {
      const equivRaw = equivMap.get(rawToken);
      if (equivRaw !== undefined) for (const eq of equivRaw) addTermBuckets(eq);
    }
  }

  const addDescendantBuckets = (ancestor: string): void => {
    const descendants = kb.descendantsOf(ancestor);
    if (descendants.size === 0) return;
    if (descendants.size <= tokenToBuckets.size) {
      for (const desc of descendants) if (tokenToBuckets.has(desc) && isSubtypeCached(kb, subtypeMemo, desc, ancestor)) addTermBuckets(desc);
    } else {
      for (const term of tokenToBuckets.keys()) if (descendants.has(term) && isSubtypeCached(kb, subtypeMemo, term, ancestor)) addTermBuckets(term);
    }
  };

  addDescendantBuckets(queryLemma);
  if (rawToken !== queryLemma) addDescendantBuckets(rawToken);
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
    if (equivLemma !== undefined) for (const c of equivLemma) if (bucket.terms.has(c)) return true;
    if (rawToken !== queryLemma) {
      const equivRaw = equivMap.get(rawToken);
      if (equivRaw !== undefined) for (const c of equivRaw) if (bucket.terms.has(c)) return true;
    }
  }
  const lemmaDesc = kb.descendantsOf(queryLemma);
  const rawDesc = rawToken !== queryLemma ? kb.descendantsOf(rawToken) : undefined;
  if (lemmaDesc.size === 0 && (rawDesc === undefined || rawDesc.size === 0)) return false;
  for (let i = 0; i < bucket.candidateTerms.length; i += 1) {
    const nodeToken = bucket.candidateTerms[i]!;
    if (
      (lemmaDesc.has(nodeToken) && isSubtypeCached(kb, subtypeMemo, nodeToken, queryLemma)) ||
      (rawDesc !== undefined && rawDesc.has(nodeToken) && isSubtypeCached(kb, subtypeMemo, nodeToken, rawToken))
    ) return true;
  }
  return false;
}

function parseTextQueryArgs(atom: FactAtom): {
  readonly hasAttrArg: boolean; readonly queryTerm: FactTerm; readonly queryValue: string;
  readonly nodeFilter: string | undefined; readonly attrFilter: string | undefined;
} | null {
  const hasAttrArg = atom.args.length === 3;
  if (atom.args.length !== 2 && !hasAttrArg) return null;
  const nodeTerm = atom.args[0];
  const attrTerm = hasAttrArg ? atom.args[1] : undefined;
  const queryTerm = hasAttrArg ? atom.args[2] : atom.args[1];
  if (nodeTerm === undefined || queryTerm === undefined || queryTerm.kind !== "literal" || typeof queryTerm.value !== "string") return null;
  return {
    hasAttrArg, queryTerm, queryValue: queryTerm.value,
    nodeFilter: nodeTerm.kind === "nodeId" ? nodeTerm.nodeId : undefined,
    attrFilter: attrTerm?.kind === "literal" && typeof attrTerm.value === "string" ? attrTerm.value : undefined
  };
}

/** Resolves read-only `text_contains(nodeId, [attribute,] needle)` predicate assertions. */
export function resolveTextContains(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  const parsedArgs = parseTextQueryArgs(atom);
  if (parsedArgs === null) return [];
  const { hasAttrArg, queryTerm, queryValue, nodeFilter, attrFilter } = parsedArgs;

  const analyzedQuery = analyzeText(normalizeQuerySeparators(queryValue));
  if (analyzedQuery.normalized.length === 0) return [];
  const queryLemmaPhrase = analyzedQuery.lemmas.join(" ");

  const index = getNodeTextIndex(context.workingMemory);
  let entries: readonly NodeTextEntry[];
  if (nodeFilter !== undefined) {
    const baseEntries = getEntriesForNode(index, nodeFilter);
    const addrEntry = attrFilter !== undefined ? getAddressEntryForNodeAttr(index, nodeFilter, attrFilter) : null;
    entries = addrEntry !== null ? [...baseEntries, addrEntry] : baseEntries;
  } else {
    entries = attrFilter !== undefined ? getEntriesForAttr(index, attrFilter) : getAllNodeTextEntries(index);
  }

  const results: BuiltinAssertion[] = [];
  const emitted = new Set<string>();
  for (const entry of entries) {
    if (attrFilter !== undefined && entry.attribute !== attrFilter) continue;
    if (!entry.parsed.normalizedSpace.includes(analyzedQuery.normalized) && !entry.parsed.lemmaText.includes(queryLemmaPhrase)) continue;
    const dedupeKey = hasAttrArg ? `${entry.nodeId}::${entry.attribute}` : entry.nodeId;
    if (emitted.has(dedupeKey)) continue;
    emitted.add(dedupeKey);

    const groundedAtom: FactAtom = {
      predicate: "text_contains",
      args: hasAttrArg ? [nodeIdTerm(entry.nodeId), literalTerm(entry.attribute), queryTerm] : [nodeIdTerm(entry.nodeId), queryTerm]
    };
    results.push({
      id: entry.sourceObsId, atom: groundedAtom, truth: "true", matchStrength: 1,
      derivationStep: buildObservationStep(`drv_tc_${entry.sourceObsId}`, entry.sourceObsId, groundedAtom, "true")
    });
  }
  return results;
}

/** Resolves read-only `matches_query(nodeId, [attribute,] query)` with separator normalization and taxonomy subtype support. */
export function resolveMatchesQuery(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  const parsedArgs = parseTextQueryArgs(atom);
  if (parsedArgs === null) return [];
  const { hasAttrArg, queryValue, nodeFilter, attrFilter } = parsedArgs;

  const analyzedQuery = analyzeText(normalizeQuerySeparators(queryValue));
  if (analyzedQuery.lemmas.length === 0) return [];

  const index = getNodeTextIndex(context.workingMemory);
  let kbCache = index.matchesQueryCache.get(context.kb);
  if (kbCache === undefined) {
    kbCache = new Map<string, CachedMatchesQueryResult>();
    index.matchesQueryCache.set(context.kb, kbCache);
  }
  const cacheKey = `${hasAttrArg ? "1" : "0"}\u0000${attrFilter !== undefined ? `1:${attrFilter}` : "0"}\u0000${queryValue}`;
  const cached = kbCache.get(cacheKey);
  if (cached !== undefined) return nodeFilter !== undefined ? (cached.byNode.get(nodeFilter) ?? EMPTY_ASSERTIONS) : cached.all;

  const grouped = attrFilter !== undefined ? getGroupedBucketIndexForAttr(index, attrFilter) : getGroupedBucketIndex(index, hasAttrArg);
  if (grouped.buckets.length === 0) {
    kbCache.set(cacheKey, { all: EMPTY_ASSERTIONS, byNode: new Map() });
    return EMPTY_ASSERTIONS;
  }

  const subtypeMemo = getKbSubtypeMemo(context.kb);
  const equivMap = getEquivalentAdjacency(context.kb);
  const tokenOrder = analyzedQuery.lemmas.map((_, i) => i);
  if (tokenOrder.length > 1) {
    tokenOrder.sort((a, b) => (grouped.tokenToBuckets.get(analyzedQuery.lemmas[a]!)?.length ?? 0) - (grouped.tokenToBuckets.get(analyzedQuery.lemmas[b]!)?.length ?? 0));
  }

  let matchedSet: Set<GroupedNodeText> | undefined;
  for (let pos = 0; pos < tokenOrder.length; pos += 1) {
    const idx = tokenOrder[pos]!;
    const queryLemma = analyzedQuery.lemmas[idx]!;
    const rawToken = analyzedQuery.tokens[idx] ?? queryLemma;
    if (matchedSet === undefined) {
      matchedSet = collectMatchingBucketsForToken(
        queryLemma, rawToken, grouped.tokenToBuckets, equivMap, context.kb, subtypeMemo
      );
    } else if (matchedSet.size <= SMALL_CANDIDATE_INTERSECT_THRESHOLD) {
      const next = new Set<GroupedNodeText>();
      for (const bucket of matchedSet) {
        if (bucketMatchesQueryToken(bucket, queryLemma, rawToken, equivMap, context.kb, subtypeMemo)) next.add(bucket);
      }
      matchedSet = next;
    } else {
      const tokenMatches = collectMatchingBucketsForToken(
        queryLemma, rawToken, grouped.tokenToBuckets, equivMap, context.kb, subtypeMemo
      );
      const next = new Set<GroupedNodeText>();
      const [smaller, larger] = matchedSet.size <= tokenMatches.size ? [matchedSet, tokenMatches] : [tokenMatches, matchedSet];
      for (const bucket of smaller) if (larger.has(bucket)) next.add(bucket);
      matchedSet = next;
    }
    if (matchedSet.size === 0) break;
  }

  if (matchedSet === undefined || matchedSet.size === 0) {
    kbCache.set(cacheKey, { all: EMPTY_ASSERTIONS, byNode: new Map() });
    return EMPTY_ASSERTIONS;
  }

  const matchedBuckets = [...matchedSet].sort((a, b) => a.order - b.order);
  const canonicalQueryTerm = literalTerm(queryValue);
  const all: BuiltinAssertion[] = [];
  const byNode = new Map<string, BuiltinAssertion[]>();

  for (const bucket of matchedBuckets) {
    const groundedAtom: FactAtom = {
      predicate: "matches_query",
      args: hasAttrArg ? [nodeIdTerm(bucket.nodeId), literalTerm(bucket.attribute), canonicalQueryTerm] : [nodeIdTerm(bucket.nodeId), canonicalQueryTerm]
    };
    const assertion: BuiltinAssertion = {
      id: bucket.primarySource, atom: groundedAtom, truth: "true", matchStrength: 1,
      derivationStep: buildObservationStep(`drv_mq_${bucket.primarySource}`, bucket.primarySource, groundedAtom, "true")
    };
    all.push(assertion);
    const nodeList = byNode.get(bucket.nodeId);
    if (nodeList !== undefined) nodeList.push(assertion);
    else byNode.set(bucket.nodeId, [assertion]);
  }

  kbCache.set(cacheKey, { all, byNode });
  return nodeFilter !== undefined ? (byNode.get(nodeFilter) ?? EMPTY_ASSERTIONS) : all;
}

/** Resolves read-only `context_matches(key, query)` over normalized `workingMemory.context[key]`. */
export function resolveContextMatches(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  if (atom.predicate !== "context_matches" || atom.args.length !== 2) return [];
  const [keyTerm, queryTerm] = atom.args;
  if (keyTerm === undefined || queryTerm === undefined || queryTerm.kind !== "literal" || typeof queryTerm.value !== "string" || queryTerm.value.trim().length === 0) {
    return [];
  }

  const { context: viewContext } = context.workingMemory;
  const keys = keyTerm.kind === "literal" && typeof keyTerm.value === "string"
    ? (Object.hasOwn(viewContext, keyTerm.value) ? [keyTerm.value] : [])
    : keyTerm.kind === "variable" ? Object.keys(viewContext).sort(compareCodeUnits) : [];

  const results: BuiltinAssertion[] = [];
  for (const key of keys) {
    const rawValue = viewContext[key];
    if (typeof rawValue !== "string") continue;
    const truth: TruthValue = contextValueMatches(rawValue, queryTerm.value) ? "true" : "false";
    const sourceId = `context_matches:${key}:${queryTerm.value}`;
    const groundedAtom: FactAtom = { predicate: "context_matches", args: [literalTerm(key), queryTerm] };
    results.push({
      id: sourceId, atom: groundedAtom, truth,
      ...(truth === "true" ? { matchStrength: 1 } : {}),
      derivationStep: buildObservationStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
    });
  }
  return results;
}
