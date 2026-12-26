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
  readonly terms: ReadonlySet<string>; readonly candidateTerms: readonly string[];
  readonly parsedList: readonly ParsedTextTerms[]; readonly primarySource: string;
};

type GroupedBucketIndex = {
  readonly buckets: readonly GroupedNodeText[];
  readonly tokenToBuckets: ReadonlyMap<string, readonly GroupedNodeText[]>;
  canonicalToBuckets: Map<string, GroupedNodeText[]> | undefined;
};

type CachedMatchesQueryResult = {
  readonly all: readonly BuiltinAssertion[];
  readonly byNode: ReadonlyMap<string, readonly BuiltinAssertion[]>;
};

type NodeTextIndex = {
  readonly nodes: WorkingMemoryState["nodes"]; readonly observationsByPredicate: WorkingMemoryState["observationsByPredicate"];
  textTokensByNode: Map<string, SymbolicObservation[]> | undefined; textTokensByAttr: Map<string, SymbolicObservation[]> | undefined;
  readonly entriesByNode: Map<string, readonly NodeTextEntry[]>; readonly entriesByAttr: Map<string, readonly NodeTextEntry[]>;
  allEntries: readonly NodeTextEntry[] | undefined; groupedByNode: GroupedBucketIndex | undefined; groupedByNodeAttr: GroupedBucketIndex | undefined;
  readonly groupedBySingleAttr: Map<string, GroupedBucketIndex>; readonly analyzedTextCache: Map<string, ParsedTextTerms | null>;
  readonly structuralTokenCache: Map<string, ParsedTextTerms>; readonly parsedObsCache: Map<string, ParsedTextTerms>;
  readonly matchesQueryCache: WeakMap<CompiledKnowledgeBase, Map<string, CachedMatchesQueryResult>>;
};

const EMPTY_ASSERTIONS: readonly BuiltinAssertion[] = Object.freeze([]);
const SMALL_CANDIDATE_INTERSECT_THRESHOLD = 64;
const SIMPLE_ALNUM_SPACE_RE = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
const ALNUM_TOKEN_RE = /[a-z0-9]+/g;
const SIMPLE_STRUCTURAL_WORD_RE = /^[A-Za-z0-9]+$/;
const STRUCTURAL_IDENTIFIER_ATTRS = new Set<string>(["kind", "layer"]);
const OPTION_FILLER_TOKENS = new Set<string>(["first", "order", "by", "to", "the", "a", "an", "of"]);
const CANONICAL_OPTION_GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ["low", ["lower", "lowest"]], ["high", ["higher", "highest"]], ["new", ["newer", "newest"]], ["old", ["older", "oldest"]],
  ["popular", ["popularity", "popularly"]], ["recent", ["recently", "recency"]], ["relevant", ["relevance", "relevancy"]],
  ["cheap", ["cheaper", "cheapest"]], ["expensive", ["expensively"]], ["asc", ["ascending"]], ["desc", ["descending"]],
  ["fast", ["faster", "fastest"]], ["slow", ["slower", "slowest"]], ["small", ["smaller", "smallest"]],
  ["large", ["larger", "largest"]], ["short", ["shorter", "shortest"]], ["long", ["longer", "longest"]],
  ["close", ["closer", "closest"]], ["near", ["nearer", "nearest"]], ["az", []], ["za", []]
];
const CANONICAL_OPTION_TOKENS: Readonly<Record<string, string>> = Object.fromEntries(
  CANONICAL_OPTION_GROUPS.flatMap(([canon, vars]): Array<readonly [string, string]> => [[canon, canon], ...vars.map((v): readonly [string, string] => [v, canon])])
);
const OPPOSING_POLARITY_PAIRS: readonly (readonly [string, string])[] = [
  ["low", "high"], ["asc", "desc"], ["az", "za"], ["new", "old"], ["cheap", "expensive"], ["least", "most"],
  ["min", "max"], ["small", "large"], ["short", "long"], ["fast", "slow"], ["up", "down"], ["first", "last"]
];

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
  const addEdge = (a: string, b: string): void => {
    if (a.length === 0 || b.length === 0 || a === b) return;
    let sa = mutable.get(a);
    if (sa === undefined) mutable.set(a, (sa = new Set<string>()));
    sa.add(b);
    let sb = mutable.get(b);
    if (sb === undefined) mutable.set(b, (sb = new Set<string>()));
    sb.add(a);
  };
  const facts = kb.factsByPredicate.get("equivalent_to");
  if (facts !== undefined) {
    for (const fact of facts) {
      if ((fact.truth ?? "true") !== "true") continue;
      const [arg0, arg1] = fact.args;
      if (arg0?.kind !== "literal" || typeof arg0.value !== "string" || arg1?.kind !== "literal" || typeof arg1.value !== "string") continue;
      const left = arg0.value.trim().toLowerCase();
      const right = arg1.value.trim().toLowerCase();
      if (left.length === 0 || right.length === 0 || left === right) continue;
      const leftLem = analyzeText(left).lemmas;
      const rightLem = analyzeText(right).lemmas;
      const ll = leftLem.length === 1 ? leftLem[0] : undefined;
      const rl = rightLem.length === 1 ? rightLem[0] : undefined;
      addEdge(left, right);
      if (ll !== undefined) addEdge(ll, right);
      if (rl !== undefined) addEdge(left, rl);
      if (ll !== undefined && rl !== undefined) addEdge(ll, rl);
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
  if (byObs === undefined) nodeTextIndexCache.set(workingMemory.nodes, (byObs = new WeakMap()));
  const existing = byObs.get(workingMemory.observationsByPredicate);
  if (existing !== undefined) return existing;
  const index: NodeTextIndex = {
    nodes: workingMemory.nodes, observationsByPredicate: workingMemory.observationsByPredicate,
    textTokensByNode: undefined, textTokensByAttr: undefined, entriesByNode: new Map(), entriesByAttr: new Map(),
    allEntries: undefined, groupedByNode: undefined, groupedByNodeAttr: undefined, groupedBySingleAttr: new Map(),
    analyzedTextCache: new Map(), structuralTokenCache: new Map(), parsedObsCache: new Map(), matchesQueryCache: new WeakMap()
  };
  byObs.set(workingMemory.observationsByPredicate, index);
  return index;
}

function indexTextTokensBy(observationsByPredicate: WorkingMemoryState["observationsByPredicate"], extractKey: (obs: SymbolicObservation) => string | undefined): Map<string, SymbolicObservation[]> {
  const map = new Map<string, SymbolicObservation[]>();
  for (const obs of observationsByPredicate.get("text_tokens") ?? []) {
    const key = extractKey(obs);
    if (key === undefined) continue;
    const list = map.get(key);
    if (list !== undefined) list.push(obs);
    else map.set(key, [obs]);
  }
  return map;
}

function ensureTextTokens(index: NodeTextIndex, byNode: boolean): Map<string, SymbolicObservation[]> {
  if (byNode) return (index.textTokensByNode ??= indexTextTokensBy(index.observationsByPredicate, (obs) => (obs.args[0]?.kind === "nodeId" ? obs.args[0].nodeId : undefined)));
  return (index.textTokensByAttr ??= indexTextTokensBy(index.observationsByPredicate, (obs) => (obs.args[1]?.kind === "literal" && typeof obs.args[1].value === "string" ? obs.args[1].value : undefined)));
}

function buildParsedTerms(normalized: string, normalizedSpace: string, tokens: readonly string[], lemmas: readonly string[], prebuiltLemmaText?: string): ParsedTextTerms {
  const terms = new Set<string>(tokens);
  const uniqueTokens = terms.size === tokens.length;
  for (const lemma of lemmas) terms.add(lemma);
  return { normalized, normalizedSpace, lemmaText: prebuiltLemmaText ?? lemmas.join(" "), tokens, lemmas, terms, candidateTerms: uniqueTokens && terms.size === tokens.length ? tokens : [...terms] };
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
  return entries.some((entry) => entry.attribute === attr && entry.parsed.normalized === normalized);
}

function getParsedObs(index: NodeTextIndex, norm: string, lemmaStr: string): ParsedTextTerms {
  const obsKey = `${norm}\u0000${lemmaStr}`;
  let parsed = index.parsedObsCache.get(obsKey);
  if (parsed === undefined) index.parsedObsCache.set(obsKey, (parsed = parseObsTextTerms(norm, lemmaStr)));
  return parsed;
}

function getEntriesForNode(index: NodeTextIndex, nodeId: string): readonly NodeTextEntry[] {
  const cached = index.entriesByNode.get(nodeId);
  if (cached !== undefined) return cached;
  const entries: NodeTextEntry[] = [];
  const obsList = ensureTextTokens(index, true).get(nodeId);
  let firstSeenAttr: string | undefined;
  let seenAttrs: Set<string> | undefined;
  if (obsList !== undefined) {
    for (const obs of obsList) {
      const [, attrArg, normArg, lemmaArg] = obs.args;
      if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string" || normArg?.kind !== "literal" || typeof normArg.value !== "string" || lemmaArg?.kind !== "literal" || typeof lemmaArg.value !== "string") continue;
      const attr = attrArg.value;
      const norm = normArg.value;
      if ((firstSeenAttr === attr || seenAttrs?.has(attr)) && hasDuplicateEntry(entries, attr, norm)) continue;
      if (firstSeenAttr === undefined) firstSeenAttr = attr;
      else if (firstSeenAttr !== attr) (seenAttrs ??= new Set<string>([firstSeenAttr])).add(attr);
      entries.push({ nodeId, attribute: attr, parsed: getParsedObs(index, norm, lemmaArg.value), sourceObsId: obs.id });
    }
  }
  const attrs = index.nodes.get(nodeId)?.attributes;
  if (attrs !== undefined) {
    for (const attr of getSortedAttrNames(attrs)) {
      const raw = attrs[attr];
      if (typeof raw !== "string" || raw.length === 0) continue;
      const hasObs = firstSeenAttr === attr || (seenAttrs?.has(attr) ?? false);
      if ((hasObs && !raw.includes("%")) || isPureAddressValue(raw)) continue;
      const parsed = analyzeAttributeText(index, attr, raw);
      if (parsed === null || (hasObs && hasDuplicateEntry(entries, attr, parsed.normalized))) continue;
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
  const obsList = ensureTextTokens(index, false).get(attrFilter);
  if (obsList !== undefined) {
    for (const obs of obsList) {
      const [nodeArg, , normArg, lemmaArg] = obs.args;
      if (nodeArg?.kind !== "nodeId" || normArg?.kind !== "literal" || typeof normArg.value !== "string" || lemmaArg?.kind !== "literal" || typeof lemmaArg.value !== "string") continue;
      const nodeId = nodeArg.nodeId;
      const norm = normArg.value;
      const prevNorm = firstNormByNode.get(nodeId);
      if (prevNorm === undefined) firstNormByNode.set(nodeId, norm);
      else if (prevNorm === norm) continue;
      else {
        const key = `${nodeId}\u0000${norm}`;
        if (extraNodeNorms?.has(key)) continue;
        (extraNodeNorms ??= new Set<string>()).add(key);
      }
      entries.push({ nodeId, attribute: attrFilter, parsed: getParsedObs(index, norm, lemmaArg.value), sourceObsId: obs.id });
    }
  }
  for (const [nodeId, snapshot] of index.nodes) {
    const raw = snapshot.attributes[attrFilter];
    if (typeof raw !== "string" || raw.length === 0) continue;
    const prevNorm = firstNormByNode.get(nodeId);
    if (prevNorm !== undefined && !raw.includes("%")) continue;
    const parsed = isPureAddressValue(raw) ? analyzeRawText(index, raw, false) : analyzeAttributeText(index, attrFilter, raw);
    if (parsed === null || (prevNorm !== undefined && (prevNorm === parsed.normalized || extraNodeNorms?.has(`${nodeId}\u0000${parsed.normalized}`)))) continue;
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
  const byNode = ensureTextTokens(index, true);
  const nodeIds = [...index.nodes.keys()];
  if (byNode.size > 0) for (const nodeId of byNode.keys()) if (!index.nodes.has(nodeId)) nodeIds.push(nodeId);
  if (nodeIds.length > 1 && !isSortedCodeUnits(nodeIds)) nodeIds.sort(compareCodeUnits);
  const all: NodeTextEntry[] = [];
  for (const nodeId of nodeIds) for (const entry of getEntriesForNode(index, nodeId)) all.push(entry);
  index.allEntries = all;
  return all;
}

function buildGroupedBucketIndex(entries: readonly NodeTextEntry[], byAttr: boolean): GroupedBucketIndex {
  const buckets: GroupedNodeText[] = [];
  const tokenToBuckets = new Map<string, GroupedNodeText[]>();
  const len = entries.length;
  if (len === 0) return { buckets, tokenToBuckets, canonicalToBuckets: undefined };
  let order = 0;
  const emitSlice = (list: readonly NodeTextEntry[], start: number, end: number): void => {
    const first = list[start]!;
    let terms = first.parsed.terms;
    let candidateTerms = first.parsed.candidateTerms;
    let parsedList: readonly ParsedTextTerms[] = [first.parsed];
    if (end > start + 1) {
      const merged = new Set<string>(terms);
      const mergedList = candidateTerms.slice();
      const extraParsed: ParsedTextTerms[] = [first.parsed];
      for (let j = start + 1; j < end; j += 1) {
        const nextParsed = list[j]!.parsed;
        extraParsed.push(nextParsed);
        for (const t of nextParsed.candidateTerms) {
          if (merged.has(t)) continue;
          merged.add(t);
          mergedList.push(t);
        }
      }
      terms = merged;
      candidateTerms = mergedList;
      parsedList = extraParsed;
    }
    const bucket: GroupedNodeText = { order, nodeId: first.nodeId, attribute: first.attribute, terms, candidateTerms, parsedList, primarySource: first.sourceObsId };
    order += 1;
    buckets.push(bucket);
    for (const term of candidateTerms) {
      const target = tokenToBuckets.get(term);
      if (target !== undefined) target.push(bucket);
      else tokenToBuckets.set(term, [bucket]);
    }
  };
  for (let idx = 0; idx < len; ) {
    const nodeId = entries[idx]!.nodeId;
    let groupEnd = idx + 1;
    while (groupEnd < len && entries[groupEnd]!.nodeId === nodeId) groupEnd += 1;
    if (!byAttr || groupEnd === idx + 1) {
      emitSlice(entries, idx, groupEnd);
    } else {
      let sorted = true;
      for (let j = idx + 1; j < groupEnd && sorted; j += 1) if (entries[j - 1]!.attribute > entries[j]!.attribute) sorted = false;
      const slice = sorted ? entries : entries.slice(idx, groupEnd).sort((a, b) => compareCodeUnits(a.attribute, b.attribute));
      for (let s = sorted ? idx : 0, sliceEnd = sorted ? groupEnd : slice.length; s < sliceEnd; ) {
        let attrEnd = s + 1;
        while (attrEnd < sliceEnd && slice[attrEnd]!.attribute === slice[s]!.attribute) attrEnd += 1;
        emitSlice(slice, s, attrEnd);
        s = attrEnd;
      }
    }
    idx = groupEnd;
  }
  return { buckets, tokenToBuckets, canonicalToBuckets: undefined };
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

function canonicalizeTokens(tokens: readonly string[], lemmas: readonly string[]): { canon: string[]; isFiller: boolean[] } {
  const canon: string[] = [];
  const isFiller: boolean[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const raw = tokens[i]!;
    const skip = (raw === "a" || raw === "z") && tokens[i + 1] === "to" ? 2 : 1;
    const partner = tokens[i + skip];
    if ((raw === "a" && partner === "z") || (raw === "z" && partner === "a")) {
      canon.push(raw + partner);
      isFiller.push(false);
      i += skip;
      continue;
    }
    const lem = lemmas[i] ?? raw;
    canon.push(CANONICAL_OPTION_TOKENS[raw] ?? CANONICAL_OPTION_TOKENS[lem] ?? lem);
    isFiller.push(OPTION_FILLER_TOKENS.has(raw));
  }
  return { canon, isFiller };
}

function hasDirectionConstraint(querySeq: readonly string[]): boolean {
  return querySeq.includes("az") || querySeq.includes("za") || OPPOSING_POLARITY_PAIRS.some(([a, b]) => querySeq.includes(a) && querySeq.includes(b));
}

function isDirectionCompatible(querySeq: readonly string[], candSeq: readonly string[], strict: boolean): boolean {
  const qAz = querySeq.includes("az");
  const qZa = querySeq.includes("za");
  if ((qAz && !qZa && !candSeq.includes("az")) || (qZa && !qAz && !candSeq.includes("za"))) return false;
  for (const [a, b] of OPPOSING_POLARITY_PAIRS) {
    const qa = querySeq.indexOf(a);
    const qb = querySeq.indexOf(b);
    const ca = candSeq.indexOf(a);
    const cb = candSeq.indexOf(b);
    if (qa !== -1 && qb !== -1) {
      if (ca === -1 || cb === -1 || (qa < qb) !== (ca < cb)) return false;
    } else if (strict && a !== "first" && a !== "least") {
      if (qa !== -1 && ((cb !== -1 && ca === -1) || (ca !== -1 && cb !== -1 && cb < ca))) return false;
      if (qb !== -1 && ((ca !== -1 && cb === -1) || (ca !== -1 && cb !== -1 && ca < cb))) return false;
    }
  }
  if (!strict) return true;
  const qLeast = querySeq.indexOf("least");
  const qMost = querySeq.indexOf("most");
  const cLeast = candSeq.indexOf("least");
  const cMost = candSeq.indexOf("most");
  if (qLeast !== -1 && qMost === -1 && (cLeast === -1 || (cMost !== -1 && cMost < cLeast))) return false;
  if (qMost !== -1 && qLeast === -1 && cLeast !== -1) return false;
  if (qLeast === -1 && qMost === -1 && cLeast !== -1) {
    const qSet = new Set(querySeq);
    for (let i = 1; i < candSeq.length; i += 1) if (candSeq[i - 1] === "least" && qSet.has(candSeq[i]!)) return false;
  }
  return true;
}

function intersectSets(a: Set<GroupedNodeText>, b: Set<GroupedNodeText>): Set<GroupedNodeText> {
  const next = new Set<GroupedNodeText>();
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) if (large.has(item)) next.add(item);
  return next;
}

function bucketMatchesDirection(bucket: GroupedNodeText, querySeq: readonly string[], strict: boolean): boolean {
  for (const parsed of bucket.parsedList) {
    if (isDirectionCompatible(querySeq, canonicalizeTokens(parsed.tokens, parsed.lemmas).canon, strict)) return true;
  }
  return false;
}

function getCanonicalToBuckets(grouped: GroupedBucketIndex): ReadonlyMap<string, readonly GroupedNodeText[]> {
  if (grouped.canonicalToBuckets !== undefined) return grouped.canonicalToBuckets;
  const map = new Map<string, GroupedNodeText[]>();
  for (const bucket of grouped.buckets) {
    const seen = new Set<string>();
    for (const parsed of bucket.parsedList) {
      for (const tok of canonicalizeTokens(parsed.tokens, parsed.lemmas).canon) {
        if (seen.has(tok)) continue;
        seen.add(tok);
        const list = map.get(tok);
        if (list !== undefined) list.push(bucket);
        else map.set(tok, [bucket]);
      }
    }
  }
  grouped.canonicalToBuckets = map;
  return map;
}

function collectMatchingBucketsForToken(
  queryLemma: string, rawToken: string, tokenToBuckets: ReadonlyMap<string, readonly GroupedNodeText[]>,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>, kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>
): Set<GroupedNodeText> {
  const matched = new Set<GroupedNodeText>();
  const addBuckets = (term: string): void => {
    const list = tokenToBuckets.get(term);
    if (list !== undefined) for (const b of list) matched.add(b);
  };
  const seeds = rawToken !== queryLemma ? [queryLemma, rawToken] : [queryLemma];
  for (const seed of seeds) {
    addBuckets(seed);
    const equiv = equivMap.get(seed);
    if (equiv !== undefined) for (const eq of equiv) addBuckets(eq);
    const descendants = kb.descendantsOf(seed);
    if (descendants.size === 0) continue;
    const iter = descendants.size <= tokenToBuckets.size ? descendants : tokenToBuckets.keys();
    for (const cand of iter) {
      if (tokenToBuckets.has(cand) && descendants.has(cand) && isSubtypeCached(kb, subtypeMemo, cand, seed)) addBuckets(cand);
    }
  }
  return matched;
}

function bucketMatchesQueryToken(
  bucket: GroupedNodeText, queryLemma: string, rawToken: string,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>, kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>
): boolean {
  const seeds = rawToken !== queryLemma ? [queryLemma, rawToken] : [queryLemma];
  for (const seed of seeds) {
    if (bucket.terms.has(seed)) return true;
    const equiv = equivMap.get(seed);
    if (equiv !== undefined) for (const c of equiv) if (bucket.terms.has(c)) return true;
    const desc = kb.descendantsOf(seed);
    if (desc.size > 0) {
      for (const nt of bucket.candidateTerms) if (desc.has(nt) && isSubtypeCached(kb, subtypeMemo, nt, seed)) return true;
    }
  }
  return false;
}

function intersectCanonicalOptionSet(
  reqTokens: readonly string[], queryCanon: readonly string[], grouped: GroupedBucketIndex,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>, kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>
): Set<GroupedNodeText> {
  if (reqTokens.length === 0) return new Set();
  const canonIndex = getCanonicalToBuckets(grouped);
  const ordered = [...new Set(reqTokens)].sort((a, b) => (canonIndex.get(a)?.length ?? 0) - (canonIndex.get(b)?.length ?? 0));
  let matched: Set<GroupedNodeText> | undefined;
  for (const tok of ordered) {
    const tokenHits = collectMatchingBucketsForToken(tok, tok, canonIndex, equivMap, kb, subtypeMemo);
    matched = matched === undefined ? tokenHits : intersectSets(matched, tokenHits);
    if (matched.size === 0) return matched;
  }
  const filtered = new Set<GroupedNodeText>();
  if (matched !== undefined) for (const b of matched) if (bucketMatchesDirection(b, queryCanon, true)) filtered.add(b);
  return filtered;
}

function findCanonicalOptionBuckets(
  queryTokens: readonly string[], queryLemmas: readonly string[], grouped: GroupedBucketIndex,
  equivMap: ReadonlyMap<string, ReadonlySet<string>>, kb: CompiledKnowledgeBase, subtypeMemo: Map<string, boolean>
): Set<GroupedNodeText> {
  const { canon, isFiller } = canonicalizeTokens(queryTokens, queryLemmas);
  const exactHits = intersectCanonicalOptionSet(canon, canon, grouped, equivMap, kb, subtypeMemo);
  if (exactHits.size > 0) return exactHits;
  const content = canon.filter((_, i) => !isFiller[i]);
  if (content.length >= 2 && content.length < canon.length) {
    const strippedHits = intersectCanonicalOptionSet(content, canon, grouped, equivMap, kb, subtypeMemo);
    if (strippedHits.size > 0) return strippedHits;
  }
  if (canon.includes("most") && !canon.includes("least")) {
    const withoutMost = content.filter((t) => t !== "most");
    if (withoutMost.length >= 1 && withoutMost.length < canon.length) {
      return intersectCanonicalOptionSet(withoutMost, canon, grouped, equivMap, kb, subtypeMemo);
    }
  }
  return new Set();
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
    const groundedAtom: FactAtom = { predicate: "text_contains", args: hasAttrArg ? [nodeIdTerm(entry.nodeId), literalTerm(entry.attribute), queryTerm] : [nodeIdTerm(entry.nodeId), queryTerm] };
    results.push({ id: entry.sourceObsId, atom: groundedAtom, truth: "true", matchStrength: 1, derivationStep: buildObservationStep(`drv_tc_${entry.sourceObsId}`, entry.sourceObsId, groundedAtom, "true") });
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
  if (kbCache === undefined) index.matchesQueryCache.set(context.kb, (kbCache = new Map<string, CachedMatchesQueryResult>()));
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
  if (tokenOrder.length > 1) tokenOrder.sort((a, b) => (grouped.tokenToBuckets.get(analyzedQuery.lemmas[a]!)?.length ?? 0) - (grouped.tokenToBuckets.get(analyzedQuery.lemmas[b]!)?.length ?? 0));
  let matchedSet: Set<GroupedNodeText> | undefined;
  for (const idx of tokenOrder) {
    const queryLemma = analyzedQuery.lemmas[idx]!;
    const rawToken = analyzedQuery.tokens[idx] ?? queryLemma;
    if (matchedSet === undefined) {
      matchedSet = collectMatchingBucketsForToken(queryLemma, rawToken, grouped.tokenToBuckets, equivMap, context.kb, subtypeMemo);
    } else if (matchedSet.size <= SMALL_CANDIDATE_INTERSECT_THRESHOLD) {
      const next = new Set<GroupedNodeText>();
      for (const bucket of matchedSet) if (bucketMatchesQueryToken(bucket, queryLemma, rawToken, equivMap, context.kb, subtypeMemo)) next.add(bucket);
      matchedSet = next;
    } else {
      matchedSet = intersectSets(matchedSet, collectMatchingBucketsForToken(queryLemma, rawToken, grouped.tokenToBuckets, equivMap, context.kb, subtypeMemo));
    }
    if (matchedSet.size === 0) break;
  }
  if (matchedSet !== undefined && matchedSet.size > 0) {
    const queryCanon = canonicalizeTokens(analyzedQuery.tokens, analyzedQuery.lemmas).canon;
    if (hasDirectionConstraint(queryCanon)) {
      const directed = new Set<GroupedNodeText>();
      for (const bucket of matchedSet) if (bucketMatchesDirection(bucket, queryCanon, false)) directed.add(bucket);
      matchedSet = directed;
    }
  }
  let matchStrength = 1;
  if (matchedSet === undefined || matchedSet.size === 0) {
    matchedSet = findCanonicalOptionBuckets(analyzedQuery.tokens, analyzedQuery.lemmas, grouped, equivMap, context.kb, subtypeMemo);
    matchStrength = 0.9;
  }
  if (matchedSet.size === 0) {
    kbCache.set(cacheKey, { all: EMPTY_ASSERTIONS, byNode: new Map() });
    return EMPTY_ASSERTIONS;
  }
  const canonicalQueryTerm = literalTerm(queryValue);
  const all: BuiltinAssertion[] = [];
  const byNode = new Map<string, BuiltinAssertion[]>();
  for (const bucket of [...matchedSet].sort((a, b) => a.order - b.order)) {
    const groundedAtom: FactAtom = { predicate: "matches_query", args: hasAttrArg ? [nodeIdTerm(bucket.nodeId), literalTerm(bucket.attribute), canonicalQueryTerm] : [nodeIdTerm(bucket.nodeId), canonicalQueryTerm] };
    const assertion: BuiltinAssertion = { id: bucket.primarySource, atom: groundedAtom, truth: "true", matchStrength, derivationStep: buildObservationStep(`drv_mq_${bucket.primarySource}`, bucket.primarySource, groundedAtom, "true") };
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
