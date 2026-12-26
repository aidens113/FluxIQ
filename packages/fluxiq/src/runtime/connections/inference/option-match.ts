/** Explicit ordering polarity inferred from a phrase. */
export type SortDirection = "asc" | "desc";

/** Canonicalized token sequence with 1-to-1 aligned raw tokens and filler flags. */
export type CanonicalizedTokens = {
  readonly canon: readonly string[];
  readonly raw: readonly string[];
  readonly isFiller: readonly boolean[];
};

/** Direction analysis over a canonicalized option phrase. */
export type DirectedOptionAnalysis = CanonicalizedTokens & {
  readonly direction: SortDirection | null;
  readonly directionPositions: ReadonlySet<number>;
};

/** Multi-word option query decomposed into primary attribute tokens and explicit direction. */
export type DirectedOptionQuery = {
  readonly primaryAttrs: readonly string[];
  readonly direction: SortDirection;
  readonly canon: readonly string[];
};

/** Minimal structural shape of a parsed text entry inside a grouped node bucket. */
export type OptionBucketEntry = {
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
};

/** Minimal structural shape of a grouped node-text bucket for option matching. */
export type OptionBucket = {
  readonly parsedList: readonly OptionBucketEntry[];
};

/** Minimal structural shape of a grouped bucket index with lazy canonical postings. */
export type OptionBucketIndex<TBucket extends OptionBucket> = {
  readonly buckets: readonly TBucket[];
  canonicalToBuckets: Map<string, TBucket[]> | undefined;
};

/** Callback returning all buckets matching a canonical query token (including equivalents/subtypes). */
export type TokenBucketCollector<TBucket extends OptionBucket> = (
  canonicalToken: string,
  canonIndex: ReadonlyMap<string, readonly TBucket[]>
) => Set<TBucket>;

/** Callback checking whether one parsed entry's canonical tokens satisfy a query canonical token. */
export type ParsedTokenMatcher = (candCanon: readonly string[], candCanonSet: ReadonlySet<string>, queryToken: string) => boolean;

const OPTION_FILLER_TOKENS = new Set<string>(["first", "order", "by", "to", "the", "a", "an", "of"]);
const DIRECTED_OPTION_META_TOKENS = new Set<string>(["sort", "sorting", "sorted", "order", "ordering", "ordered"]);
const CANONICAL_OPTION_GROUPS: readonly (readonly [string, readonly string[]])[] = [
  ["low", ["lower", "lowest"]], ["high", ["higher", "highest"]], ["new", ["newer", "newest"]], ["old", ["older", "oldest"]],
  ["popular", ["popularity", "popularly"]], ["recent", ["recently", "recency"]], ["relevant", ["relevance", "relevancy"]],
  ["cheap", ["cheaper", "cheapest"]], ["expensive", ["expensively"]], ["asc", ["ascending", "ascend"]], ["desc", ["descending", "descend"]],
  ["fast", ["faster", "fastest"]], ["slow", ["slower", "slowest"]], ["small", ["smaller", "smallest"]],
  ["large", ["larger", "largest"]], ["short", ["shorter", "shortest"]], ["long", ["longer", "longest"]],
  ["close", ["closer", "closest"]], ["near", ["nearer", "nearest"]], ["rating", ["rated", "ratings"]], ["az", []], ["za", []]
];
const CANONICAL_OPTION_TOKENS: Readonly<Record<string, string>> = Object.fromEntries(
  CANONICAL_OPTION_GROUPS.flatMap(([canon, vars]): Array<readonly [string, string]> => [
    [canon, canon],
    ...vars.map((v): readonly [string, string] => [v, canon])
  ])
);
const OPPOSING_POLARITY_PAIRS: readonly (readonly [string, string])[] = [
  ["low", "high"], ["asc", "desc"], ["az", "za"], ["new", "old"], ["cheap", "expensive"], ["least", "most"],
  ["min", "max"], ["small", "large"], ["short", "long"], ["fast", "slow"], ["up", "down"], ["first", "last"]
];
const DIRECTED_POLARITY_PAIRS: readonly (readonly [string, string])[] = [
  ["low", "high"], ["old", "new"], ["small", "large"], ["cheap", "expensive"], ["min", "max"], ["least", "most"]
];
const ASC_SUPERLATIVE_TOKENS = new Set<string>(["lowest", "cheapest", "smallest", "oldest"]);
const DESC_SUPERLATIVE_TOKENS = new Set<string>(["highest", "largest", "newest"]);
const EMPTY_POSITIONS: ReadonlySet<number> = new Set<number>();

function intersectSets<T>(a: Set<T>, b: Set<T>): Set<T> {
  const next = new Set<T>();
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) if (large.has(item)) next.add(item);
  return next;
}

/** Canonicalizes option tokens, collapsing `a [to] z` / `z [to] a` and recording filler positions. */
export function canonicalizeOptionTokens(tokens: readonly string[], lemmas: readonly string[]): CanonicalizedTokens {
  const canon: string[] = [];
  const raw: string[] = [];
  const isFiller: boolean[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const rawToken = tokens[i]!;
    const skip = (rawToken === "a" || rawToken === "z") && tokens[i + 1] === "to" ? 2 : 1;
    const partner = tokens[i + skip];
    if ((rawToken === "a" && partner === "z") || (rawToken === "z" && partner === "a")) {
      const merged = rawToken + partner;
      canon.push(merged);
      raw.push(merged);
      isFiller.push(false);
      i += skip;
      continue;
    }
    const lem = lemmas[i] ?? rawToken;
    canon.push(CANONICAL_OPTION_TOKENS[rawToken] ?? CANONICAL_OPTION_TOKENS[lem] ?? lem);
    raw.push(rawToken);
    isFiller.push(OPTION_FILLER_TOKENS.has(rawToken));
  }
  return { canon, raw, isFiller };
}

/** Infers explicit ascending/descending polarity and marks the token positions that encode direction. */
export function analyzeDirectedOption(tokens: readonly string[], lemmas: readonly string[]): DirectedOptionAnalysis {
  const { canon, raw, isFiller } = canonicalizeOptionTokens(tokens, lemmas);
  let directionPositions: Set<number> | undefined;
  let consumedCanon: Set<string> | undefined;
  const markPos = (idx: number): void => {
    (directionPositions ??= new Set<number>()).add(idx);
  };
  const markCanon = (target: string): void => {
    for (let i = 0; i < canon.length; i += 1) if (canon[i] === target) markPos(i);
  };

  let hasAsc = false;
  let hasDesc = false;
  let hasSingleAscSignal = false;
  let hasSingleDescSignal = false;

  if (canon.includes("asc")) {
    hasAsc = true;
    markCanon("asc");
  }
  if (canon.includes("desc")) {
    hasDesc = true;
    markCanon("desc");
  }
  if (canon.includes("az")) {
    hasAsc = true;
    hasSingleAscSignal = true;
    markCanon("az");
  }
  if (canon.includes("za")) {
    hasDesc = true;
    hasSingleDescSignal = true;
    markCanon("za");
  }

  for (const [ascTok, descTok] of DIRECTED_POLARITY_PAIRS) {
    const aIdx = canon.indexOf(ascTok);
    const bIdx = canon.indexOf(descTok);
    if (aIdx === -1 || bIdx === -1) continue;
    if (aIdx < bIdx) hasAsc = true;
    else hasDesc = true;
    (consumedCanon ??= new Set<string>()).add(ascTok);
    consumedCanon.add(descTok);
    markCanon(ascTok);
    markCanon(descTok);
  }

  if (canon.includes("expensive")) {
    const hasMost = canon.includes("most");
    const hasLeast = canon.includes("least");
    if (hasMost && !hasLeast) {
      if (!consumedCanon?.has("expensive")) {
        hasDesc = true;
        hasSingleDescSignal = true;
        markCanon("expensive");
      }
      markCanon("most");
    } else if (hasLeast && !hasMost) {
      if (!consumedCanon?.has("expensive")) {
        hasAsc = true;
        hasSingleAscSignal = true;
        markCanon("expensive");
      }
      markCanon("least");
    } else if (hasMost && hasLeast) {
      markCanon("expensive");
    }
  }

  for (let i = 0; i < raw.length; i += 1) {
    const c = canon[i]!;
    if (consumedCanon?.has(c)) continue;
    const r = raw[i]!;
    if (ASC_SUPERLATIVE_TOKENS.has(r)) {
      hasAsc = true;
      hasSingleAscSignal = true;
      markPos(i);
    } else if (DESC_SUPERLATIVE_TOKENS.has(r)) {
      hasDesc = true;
      hasSingleDescSignal = true;
      markPos(i);
    }
  }

  if (hasSingleAscSignal && !consumedCanon?.has("high") && canon.includes("high")) hasDesc = true;
  if (hasSingleDescSignal && !consumedCanon?.has("low") && canon.includes("low")) hasAsc = true;

  const direction: SortDirection | null = hasAsc && !hasDesc ? "asc" : hasDesc && !hasAsc ? "desc" : null;
  return { canon, raw, isFiller, direction, directionPositions: directionPositions ?? EMPTY_POSITIONS };
}

/** Convenience helper returning the explicit sort direction of a phrase, or `null` if none/ambiguous. */
export function inferSortDirection(tokens: readonly string[], lemmas: readonly string[]): SortDirection | null {
  return analyzeDirectedOption(tokens, lemmas).direction;
}

/** Extracts `{ primaryAttrs, direction }` for multi-word directed queries; returns `null` for single-word or attribute-less queries. */
export function extractDirectedOptionQuery(
  tokens: readonly string[],
  lemmas: readonly string[],
  precomputed?: DirectedOptionAnalysis
): DirectedOptionQuery | null {
  if (tokens.length < 2) return null;
  const analysis = precomputed ?? analyzeDirectedOption(tokens, lemmas);
  if (analysis.direction === null) return null;
  const primaryAttrs: string[] = [];
  for (let i = 0; i < analysis.canon.length; i += 1) {
    if (analysis.directionPositions.has(i) || analysis.isFiller[i]) continue;
    if (DIRECTED_OPTION_META_TOKENS.has(analysis.raw[i]!)) continue;
    primaryAttrs.push(analysis.canon[i]!);
  }
  if (primaryAttrs.length === 0) return null;
  return { primaryAttrs, direction: analysis.direction, canon: analysis.canon };
}

/** Returns `true` when the query encodes a polarity or direction constraint that Stage 1 must enforce. */
export function hasDirectionConstraint(queryAnalysis: DirectedOptionAnalysis): boolean {
  if (queryAnalysis.direction !== null) return true;
  const seq = queryAnalysis.canon;
  return seq.includes("az") || seq.includes("za") || OPPOSING_POLARITY_PAIRS.some(([a, b]) => seq.includes(a) && seq.includes(b));
}

function isDirectionCompatible(queryAnalysis: DirectedOptionAnalysis, candAnalysis: DirectedOptionAnalysis, strict: boolean): boolean {
  if (queryAnalysis.direction !== null && candAnalysis.direction !== null && queryAnalysis.direction !== candAnalysis.direction) {
    return false;
  }
  const querySeq = queryAnalysis.canon;
  const candSeq = candAnalysis.canon;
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

/** Returns `true` when at least one parsed entry of `bucket` is direction-compatible with `queryAnalysis`. */
export function bucketMatchesDirection(bucket: OptionBucket, queryAnalysis: DirectedOptionAnalysis, strict: boolean): boolean {
  for (const parsed of bucket.parsedList) {
    if (isDirectionCompatible(queryAnalysis, analyzeDirectedOption(parsed.tokens, parsed.lemmas), strict)) return true;
  }
  return false;
}

function getCanonicalToBuckets<TBucket extends OptionBucket>(grouped: OptionBucketIndex<TBucket>): ReadonlyMap<string, readonly TBucket[]> {
  if (grouped.canonicalToBuckets !== undefined) return grouped.canonicalToBuckets;
  const map = new Map<string, TBucket[]>();
  for (const bucket of grouped.buckets) {
    const seen = new Set<string>();
    for (const parsed of bucket.parsedList) {
      for (const tok of canonicalizeOptionTokens(parsed.tokens, parsed.lemmas).canon) {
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

function intersectCanonicalTokens<TBucket extends OptionBucket>(
  reqTokens: readonly string[],
  grouped: OptionBucketIndex<TBucket>,
  collectForToken: TokenBucketCollector<TBucket>
): Set<TBucket> {
  if (reqTokens.length === 0) return new Set();
  const canonIndex = getCanonicalToBuckets(grouped);
  const ordered = [...new Set(reqTokens)].sort((a, b) => (canonIndex.get(a)?.length ?? 0) - (canonIndex.get(b)?.length ?? 0));
  let matched: Set<TBucket> | undefined;
  for (const tok of ordered) {
    const tokenHits = collectForToken(tok, canonIndex);
    matched = matched === undefined ? tokenHits : intersectSets(matched, tokenHits);
    if (matched.size === 0) return matched;
  }
  return matched ?? new Set();
}

function intersectCanonicalOptionSet<TBucket extends OptionBucket>(
  reqTokens: readonly string[],
  queryAnalysis: DirectedOptionAnalysis,
  grouped: OptionBucketIndex<TBucket>,
  collectForToken: TokenBucketCollector<TBucket>
): Set<TBucket> {
  const matched = intersectCanonicalTokens(reqTokens, grouped, collectForToken);
  if (matched.size === 0) return matched;
  const filtered = new Set<TBucket>();
  for (const bucket of matched) if (bucketMatchesDirection(bucket, queryAnalysis, true)) filtered.add(bucket);
  return filtered;
}

function findDirectedOptionBuckets<TBucket extends OptionBucket>(
  directedQuery: DirectedOptionQuery,
  grouped: OptionBucketIndex<TBucket>,
  collectForToken: TokenBucketCollector<TBucket>,
  parsedMatchesToken: ParsedTokenMatcher
): Set<TBucket> {
  const candidates = intersectCanonicalTokens(directedQuery.primaryAttrs, grouped, collectForToken);
  if (candidates.size === 0) return candidates;
  const filtered = new Set<TBucket>();
  for (const bucket of candidates) {
    if (bucket.parsedList.length === 1) {
      const only = bucket.parsedList[0]!;
      if (inferSortDirection(only.tokens, only.lemmas) === directedQuery.direction) filtered.add(bucket);
      continue;
    }
    for (const parsed of bucket.parsedList) {
      const candAnalysis = analyzeDirectedOption(parsed.tokens, parsed.lemmas);
      if (candAnalysis.direction !== directedQuery.direction) continue;
      const candSet = new Set(candAnalysis.canon);
      if (directedQuery.primaryAttrs.every((attr) => parsedMatchesToken(candAnalysis.canon, candSet, attr))) {
        filtered.add(bucket);
        break;
      }
    }
  }
  return filtered;
}

/** Stage 2 canonical option matcher with filler stripping, direction equivalence, and polarity safety. */
export function findCanonicalOptionBuckets<TBucket extends OptionBucket>(
  queryTokens: readonly string[],
  queryLemmas: readonly string[],
  grouped: OptionBucketIndex<TBucket>,
  collectForToken: TokenBucketCollector<TBucket>,
  parsedMatchesToken: ParsedTokenMatcher
): Set<TBucket> {
  const analysis = analyzeDirectedOption(queryTokens, queryLemmas);
  const { canon, isFiller } = analysis;
  const exactHits = intersectCanonicalOptionSet(canon, analysis, grouped, collectForToken);
  if (exactHits.size > 0) return exactHits;

  const content = canon.filter((_, i) => !isFiller[i]);
  const strippedHits =
    content.length >= 2 && content.length < canon.length
      ? intersectCanonicalOptionSet(content, analysis, grouped, collectForToken)
      : new Set<TBucket>();
  const directedQuery = extractDirectedOptionQuery(queryTokens, queryLemmas, analysis);
  const directedHits =
    directedQuery !== null
      ? findDirectedOptionBuckets(directedQuery, grouped, collectForToken, parsedMatchesToken)
      : new Set<TBucket>();
  if (strippedHits.size > 0 || directedHits.size > 0) {
    if (strippedHits.size === 0) return directedHits;
    if (directedHits.size === 0) return strippedHits;
    const merged = new Set<TBucket>(strippedHits);
    for (const bucket of directedHits) merged.add(bucket);
    return merged;
  }

  if (canon.includes("most") && !canon.includes("least")) {
    const withoutMost = content.filter((t) => t !== "most");
    if (withoutMost.length >= 1 && withoutMost.length < canon.length) {
      return intersectCanonicalOptionSet(withoutMost, analysis, grouped, collectForToken);
    }
  }
  return new Set();
}
