import { markRangeConsumed, type ClauseSegment, type TextRange } from "./clause-splitter.ts";

export type ExpandedSearchMatch = {
  readonly query: string;
  readonly siteHint?: string;
  readonly searchScope?: string;
  readonly filterHint?: string;
  readonly matchStart: number;
  readonly matchEnd: number;
};

export type FacetFilterClause = {
  readonly facet: string;
  readonly optional: boolean;
  readonly matchStart: number;
  readonly matchEnd: number;
};

export type SelectToViewClause = {
  readonly target: string;
  readonly section: string;
  readonly matchStart: number;
  readonly matchEnd: number;
};

export type ImperativeSortMatch = {
  readonly rawOption: string;
  readonly direction?: "asc" | "desc";
  readonly hasExplicitTarget: boolean;
  readonly optional: boolean;
};

const SORT_TARGET_SRC =
  "(?:the\\s+)?(?:[a-zA-Z]+\\s+)?(?:results?|items?|products?|rows?|records?|entries|cards?|listings?|posts?|stories|papers?|packages?|crates?|questions?|books?|quests?|repos?|repositories|them|list)";

export const SHARED_SORT_DIR_SRC =
  "(?:newest\\s+to\\s+oldest|oldest\\s+to\\s+newest|highest\\s+to\\s+lowest|lowest\\s+to\\s+highest|most\\s+recent\\s+to\\s+oldest|most\\s+viewed\\s+first|least\\s+viewed\\s+first|most\\s+popular\\s+first|newest\\s+first|oldest\\s+first|latest\\s+first|most\\s+recent\\s+first|earliest\\s+first|highest\\s+first|lowest\\s+first|largest\\s+first|smallest\\s+first|most\\s+first|least\\s+first|longest\\s+first|shortest\\s+first|high\\s+to\\s+low|low\\s+to\\s+high|ascending|descending|asc|desc|newest|oldest|latest|most\\s+recent|earliest|highest\\s+rated|lowest\\s+rated|highest|lowest|largest|smallest|most\\s+popular|a\\s*(?:to|-)\\s*z|z\\s*(?:to|-)\\s*a)";

const OPTIONAL_SORT_CONTROL_RE = /\s+if\s+(?:a|the)\s+(?:sort\s+)?control\s+is\s+(?:available|present)\s*$/iu;
const OPTIONAL_FILTER_CONTROL_RE = /\s+if\s+(?:(?:a|the)\s+(?:filter\s+)?control\s+is\s+(?:available|present)|multiple\s+[a-z\s]{1,28}\s+appear)\s*$/iu;

const IMPERATIVE_SORT_RE = new RegExp(
  `^\\s*(?:please\\s+)?(?:sort|order)\\s+(?:(${SORT_TARGET_SRC})\\s+)?by\\s+(.+)$`,
  "iu"
);

const SORT_OPTION_PAREN_RE = new RegExp(
  `^([^()]+?)\\s*\\(\\s*(${SHARED_SORT_DIR_SRC})\\s*\\)(?:\\s+or\\s+.+)?$`,
  "iu"
);

const SORT_OPTION_COLON_RE = new RegExp(
  `^([^:]+?):\\s*(${SHARED_SORT_DIR_SRC})(?:\\s+or\\s+.+)?$`,
  "iu"
);

const SORT_OPTION_INLINE_RE = new RegExp(
  `^(.+?)\\s*,?\\s+(?:from\\s+)?(${SHARED_SORT_DIR_SRC})(?:\\s+or\\s+.+)?$`,
  "iu"
);

const SORT_OPTION_ALT_PAREN_RE = /^([^()]+?)\s*\(\s*or\s+[^()]+\)\s*$/iu;
const SORT_UNSAFE_WORDS_RE =
  /\b(?:and|then|email|send|notify|delete|remove|publish|deploy|submit|buy|purchase)\b/iu;

const USE_SEARCH_BOX_RE =
  /\buse\s+(?:the\s+)?[^,;]{1,42}?\s+search\s+(?:box|bar|field|input)\s+to\s+(?:look\s*up|lookup|search(?:\s+for)?)\s+(?:"([^"]+)"|'([^']+)')/iu;

const SEARCH_WITH_SCOPE_RE =
  /\b(?:run\s+a\s+(?:quick\s+)?search\s+for|search(?:\s+or\s+filter)?(?:\s+(?:for|the\s+(?:[a-zA-Z0-9.-]+\s+){1,4}for|[a-zA-Z0-9.-]{1,24}\s+for))?|look\s*up|lookup|query)\s+(?:(?:the\s+)?(?:condition|keyword|term|topic|phrase|artist|author|title|query)\s+)?(?:"([^"]+)"|'([^']+)')(?:\s+using\s+(?:the\s+)?[^,;.]{1,40}?\s+search\s+(?:box|bar|field|input))?(?:\s+filtered\s+to\s+([a-zA-Z0-9][a-zA-Z0-9\s-]{0,28}?)(?=\s+only\b|\s+in\b|\s*[,;.]|\s*$)(?:\s+only)?)?(?:\s+in\s+(?:the\s+)?(all\s+fields?|any\s+fields?|full\s+text|title|abstract|body|description|summary|subject|author|authors|name|names|tags?|metadata|content|everything)(?:\s+field|\s+scope|\s+mode|\s+only)?)?/iu;

const SEARCH_UNQUOTED_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:run\s+a\s+(?:quick\s+)?search\s+for|search(?:\s+or\s+filter)?(?:\s+(?:for|the\s+(?:[a-zA-Z0-9.-]+\s+){1,4}for|[a-zA-Z0-9.-]{1,24}\s+for))?|look\s*up|lookup|query)\s+(?:(?:the\s+)?(?:condition|keyword|term|topic|phrase|artist|author|title|query)\s+)?([a-zA-Z0-9][a-zA-Z0-9\s&+'/-]*?)(?:\s+in\s+(?:the\s+)?(all\s+fields?|any\s+fields?|full\s+text|title|abstract|body|description|summary|subject|author|authors|name|names|tags?|metadata|content|everything)(?:\s+field|\s+scope|\s+mode|\s+only)?)?$/iu;

const FACET_FILTER_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:filter(?:ed)?|narrow)\s+(?:the\s+(?:[a-z]+\s+)?(?:results?|items?|list|catalog|rows?|entries|records?|specifications?)\s+)?to\s+([A-Za-z0-9][A-Za-z0-9\s'/-]{0,42}?)(?:\s+only)?(?:\s+if\s+(?:(?:a|the)\s+(?:filter\s+)?control\s+is\s+(?:available|present)|multiple\s+[a-z\s]{1,28}\s+appear))?\s*$/iu;

const FACET_FORBIDDEN_RE =
  /\b(?:whose|where|that|which|who|and|then|email|send|notify|delete|remove|publish|deploy|submit|buy|purchase|compare|compute|calculate|average|sum|exceed|survived)\b/iu;

const SELECT_TO_VIEW_RE =
  /^\s*(?:please\s+)?select\s+(?:'([^']+)'|"([^"]+)"|([A-Z][a-zA-Z0-9\s-]{0,30}?))\s+to\s+(?:view|see|browse|show|list)\s+(?:its|the|all)(?:\s+[a-zA-Z0-9_-]+){1,3}\s*$/iu;

const OPEN_OBJ_VERB_RE =
  /\b(?:extract(?:ing)?|return(?:ing)?|keep(?:ing)?|collect(?:ing)?|read(?:ing)?|list(?:ing)?|browse|browsing|inspect(?:ing)?|gather(?:ing)?|fetch(?:ing)?|export(?:ing)?|output(?:ting)?|report(?:ing)?|capture|capturing|compile|compiling|take|taking|pick(?:ing)?|grab|pull|look\s+at|filter(?:ing)?\s+to)\b/giu;

const OPEN_OBJ_STOP_WORDS = new Set([
  "from", "in", "on", "at", "under", "over", "above", "below", "across", "through",
  "with", "without", "whose", "where", "that", "which", "who", "when", "while",
  "as", "to", "for", "but", "if", "unless", "until", "because",
  "shown", "displayed", "reported", "found", "requiring", "require",
  "requires", "released", "assumed", "designated", "marked", "labeled", "labelled",
  "priced", "awarded", "starting", "filtered", "sorted", "ordered", "deduplicated",
  "preserving", "returning", "extracting", "collecting", "keeping", "reading"
]);

const OPEN_OBJ_CONJ_STOP_AFTER_RE =
  /^(?:return|extract|collect|list|keep|read|open|search|sort|filter|narrow|email|send|notify|delete|remove|publish|deploy|submit|buy|purchase|compare|compute|calculate|flag|triage|save|export|go|navigate|locate|find|take|pick)\b/iu;

const OPEN_OBJ_FORBIDDEN_WORDS = new Set([
  "not", "no", "never", "without", "excluding", "email", "send", "notify",
  "delete", "remove", "publish", "deploy", "submit", "buy", "purchase", "order",
  "compare", "compute", "calculate", "average", "median", "sum", "exceed",
  "survived", "unknown", "proprietary", "baseline", "audit", "grouped", "quarter",
  "winter", "summer", "spring", "fall", "autumn", "manager", "shoes", "stores",
  "logs", "ops", "rebalancing", "something", "anything", "better", "useful", "nicer"
]);

const CONTAINER_NOUN_WORDS = new Set([
  "table", "tables", "list", "lists", "grid", "grids", "directory", "directories",
  "catalog", "catalogs", "section", "sections", "page", "pages", "view", "views",
  "panel", "panels", "board", "boards", "schedule", "contents", "chapter",
  "chapters", "module", "modules", "category", "categories", "collection",
  "collections", "index", "hub", "cards", "card", "rows", "row", "results",
  "result", "listings", "listing", "entries", "entry", "items", "item",
  "navigation", "nav", "menu", "bar", "sidebar", "header", "footer", "guide",
  "reference", "tree", "feed", "queue", "archive", "portal", "forum", "box",
  "leaderboard", "leaderboards", "definition"
]);

const PREP_CONTAINER_RE =
  /\b(?:(?:listed|shown|displayed|found|available)\s+)?(?:from|in|under|on|at)\s+(?:the|that|this|its|both|each|their)?\s*((?!(?:as|with|where|whose|that|who|which|and|or)\b)[A-Za-z0-9][A-Za-z0-9'’/-]*(?:\s+(?!(?:as|with|where|whose|that|who|which|and|or)\b)[A-Za-z0-9][A-Za-z0-9'’/-]*){0,5})/giu;

const SAFE_CONDITIONAL_RE =
  /\bif\s+(?:(?:the|a)\s+(?:filter|sort)\s+control\s+is\s+(?:available|present)|paginated|multiple\s+[a-z][a-z\s]{0,24}\s+appear|(?:shown|present|available|listed|not\s+labeled))\b/giu;

const SAFE_EXTRA_GLUE_RE =
  /\b(?:shown\s+in\s+parentheses|in\s+parentheses|starting\s+from\s+(?:'[^']+'|"[^"]+")|as\s+a\s+(?:table|list|grid)|returning\s+(?:a\s+|the\s+)?(?:table|list|grid)|return\s+them\s+as\s+a\s+(?:table|list|grid)|filtered\s+to\s+[A-Za-z0-9\s-]{1,28}?\s+only)\b/giu;

const SAFE_PARENS_FORBIDDEN_RE =
  /\b(?:delete|remove|publish|deploy|submit|buy|purchase|email|send|notify|pay|checkout|bypass|override|disable|ignore|average|sum|compute|calculate|compare|exceed|survived)\b/iu;

const SAFE_PARENS_KIND_RE =
  /^\s*(?:read-only\s+(?:browsing|browse)(?:\s+only)?|case[- ]?(?:in)?sensitive|inclusive|if\s+paginated|if\s+(?:the|a)\s+(?:filter|sort)\s+control\s+is\s+(?:available|present)|such\s+as\s+[^()]+|handling\s+[^()]+|combining\s+[^()]+|pairing\s+[^()]+|joining\s+[^()]+|advancing\s+or\s+loading\s+more\s+[^()]+|stopping\s+after\s+[^()]+|or\s+[^()]+\s+if\s+[^()]+\s+(?:not\s+labeled|not\s+shown|unavailable|missing)|without\s+[A-Za-z0-9]{2,12}|page\s+1|batch\s+1)\s*$/iu;

const FIND_MAIN_CONTAINER_RE =
  /\b(?:find|locate)\s+(?:the\s+)?(?:(?:main|primary)\s+(?:list\s+of\s+)?[a-zA-Z0-9][a-zA-Z0-9\s-]{1,36}|[a-zA-Z0-9][a-zA-Z0-9\s-]{1,28}(?=\s+listed\s+under\b))(?=\s*,|\s+and\b|\s+open\b|\s+listed\b|$)/giu;

const LISTED_UNDER_PROPER_RE =
  /\b(?:listed\s+)?under\s+([A-Z][a-zA-Z0-9'’/-]*(?:\s+[A-Z][a-zA-Z0-9'’/-]*){0,2})\b/gu;

const POSSESSIVE_CONTAINER_RE =
  /\b(?:(?:in|from|locate|find)\s+(?:the|that|this)\s+)?[A-Za-z0-9][A-Za-z0-9'’ -]{1,36}['’]s\s+[A-Za-z0-9][A-Za-z0-9 -]{0,24}\s+(?:table|list|contents|grid|directory|section|catalog)\b/giu;

const LEADING_FIND_OPEN_RE =
  /^\s*(?:please\s+)?(?:open|navigate\s+to|go\s+to|visit|head\s+to|switch\s+to|jump\s+to|locate|find)\s+/iu;

export function parseSortDirectionHint(rawDir: string): "asc" | "desc" {
  const lower = rawDir.toLowerCase().replace(/\s+/gu, " ").trim();
  if (
    lower.includes("newest to oldest") ||
    lower.includes("highest to lowest") ||
    lower.includes("high to low") ||
    lower.includes("most recent to oldest") ||
    lower.includes("most viewed") ||
    lower.includes("most popular") ||
    lower.includes("desc") ||
    lower.includes("largest") ||
    lower.includes("highest") ||
    lower.includes("newest") ||
    lower.includes("latest") ||
    lower.includes("most recent") ||
    lower.includes("longest") ||
    lower === "most first" ||
    lower.startsWith("z")
  ) {
    return "desc";
  }
  return "asc";
}

/** Parses an imperative UI sort clause, choosing the primary option when alternatives are offered. */
export function parseImperativeSortOption(text: string): ImperativeSortMatch | undefined {
  const match = IMPERATIVE_SORT_RE.exec(text);
  if (match === null || match[2] === undefined) return undefined;
  const hasExplicitTarget = match[1] !== undefined;
  let body = match[2].trim().replace(/[.!?]+$/u, "").trim();
  const optional = OPTIONAL_SORT_CONTROL_RE.test(body);
  if (optional) body = body.replace(OPTIONAL_SORT_CONTROL_RE, "").trim();
  if (body.length === 0 || SORT_UNSAFE_WORDS_RE.test(body)) return undefined;

  const parenMatch = SORT_OPTION_PAREN_RE.exec(body);
  if (parenMatch !== null && parenMatch[1] !== undefined && parenMatch[2] !== undefined) {
    const primary = `${parenMatch[1].trim()} (${parenMatch[2].trim()})`;
    return { rawOption: primary, direction: parseSortDirectionHint(parenMatch[2]), hasExplicitTarget, optional };
  }
  const colonMatch = SORT_OPTION_COLON_RE.exec(body);
  if (colonMatch !== null && colonMatch[1] !== undefined && colonMatch[2] !== undefined) {
    const primary = `${colonMatch[1].trim()}: ${colonMatch[2].trim()}`;
    return { rawOption: primary, direction: parseSortDirectionHint(colonMatch[2]), hasExplicitTarget, optional };
  }
  const altParenMatch = SORT_OPTION_ALT_PAREN_RE.exec(body);
  if (altParenMatch !== null && altParenMatch[1] !== undefined) {
    return { rawOption: altParenMatch[1].trim(), hasExplicitTarget, optional };
  }
  const inlineMatch = SORT_OPTION_INLINE_RE.exec(body);
  if (inlineMatch !== null && inlineMatch[2] !== undefined) {
    const hasAlt = /\s+or\s+/iu.test(body);
    const primary = hasAlt ? `${(inlineMatch[1] ?? "").trim()} ${inlineMatch[2].trim()}`.trim() : body;
    return { rawOption: primary, direction: parseSortDirectionHint(inlineMatch[2]), hasExplicitTarget, optional };
  }
  if (/\bor\b/iu.test(body)) {
    const primary = body.split(/\s+or\s+/iu)[0]?.trim() ?? "";
    if (primary.length === 0) return undefined;
    return { rawOption: primary, hasExplicitTarget, optional };
  }
  return { rawOption: body, hasExplicitTarget, optional };
}

/** Parses natural search clauses including catalog-scoped search, quick search, and search boxes. */
export function stripExpandedSearchClause(text: string): ExpandedSearchMatch | undefined {
  const boxMatch = USE_SEARCH_BOX_RE.exec(text);
  if (boxMatch !== null && boxMatch.index !== undefined) {
    const query = (boxMatch[1] ?? boxMatch[2] ?? "").trim();
    if (query.length > 0) {
      return { query, matchStart: boxMatch.index, matchEnd: boxMatch.index + boxMatch[0].length };
    }
  }
  const quotedMatch = SEARCH_WITH_SCOPE_RE.exec(text);
  if (quotedMatch !== null && quotedMatch.index !== undefined) {
    const query = (quotedMatch[1] ?? quotedMatch[2] ?? "").trim();
    if (query.length > 0) {
      const rawScope = quotedMatch[4]?.trim();
      const rawFilter = quotedMatch[3]?.trim();
      return {
        query,
        ...(rawFilter !== undefined && rawFilter.length > 0 ? { filterHint: rawFilter } : {}),
        ...(rawScope !== undefined && rawScope.length > 0 ? { searchScope: rawScope.toLowerCase().replace(/\s+/gu, "_") } : {}),
        matchStart: quotedMatch.index,
        matchEnd: quotedMatch.index + quotedMatch[0].length
      };
    }
  }
  const unquotedMatch = SEARCH_UNQUOTED_CLAUSE_RE.exec(text);
  if (unquotedMatch !== null && unquotedMatch.index !== undefined) {
    const query = (unquotedMatch[1] ?? "").trim();
    if (query.length > 0) {
      const rawScope = unquotedMatch[2]?.trim();
      return {
        query,
        ...(rawScope !== undefined && rawScope.length > 0 ? { searchScope: rawScope.toLowerCase().replace(/\s+/gu, "_") } : {}),
        matchStart: unquotedMatch.index,
        matchEnd: unquotedMatch.index + unquotedMatch[0].length
      };
    }
  }
  return undefined;
}

/** Parses a UI facet filter/narrow clause such as `"narrow the results to Courses if multiple resource types appear"`. */
export function parseFacetFilterClause(text: string): FacetFilterClause | undefined {
  const match = FACET_FILTER_CLAUSE_RE.exec(text);
  if (match === null || match.index === undefined || match[1] === undefined) return undefined;
  const facet = match[1].trim();
  if (facet.length === 0 || FACET_FORBIDDEN_RE.test(facet)) return undefined;
  const optional = OPTIONAL_FILTER_CONTROL_RE.test(match[0]);
  return { facet, optional, matchStart: match.index, matchEnd: match.index + match[0].length };
}

/** Parses a `"select <Target> to view its <items>"` navigation/facet clause. */
export function parseSelectToViewClause(text: string): SelectToViewClause | undefined {
  const match = SELECT_TO_VIEW_RE.exec(text);
  if (match === null || match.index === undefined) return undefined;
  const target = (match[1] ?? match[2] ?? match[3] ?? "").trim();
  if (target.length === 0 || FACET_FORBIDDEN_RE.test(target)) return undefined;
  const section = target.toLowerCase().replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
  if (section.length === 0) return undefined;
  return { target, section, matchStart: match.index, matchEnd: match.index + match[0].length };
}

/** Marks safe structural, procedural, or disclaimer parenthetical notes as consumed. */
export function consumeSafeParentheticals(text: string, mask: boolean[]): void {
  let depth = 0;
  let openIdx = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(") {
      if (depth === 0) openIdx = i;
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
      if (depth === 0 && openIdx >= 0) {
        const inner = text.slice(openIdx + 1, i);
        if (!SAFE_PARENS_FORBIDDEN_RE.test(inner) && SAFE_PARENS_KIND_RE.test(inner)) {
          markRangeConsumed(mask, openIdx, i + 1);
        }
        openIdx = -1;
      }
    }
  }
}

/** Consumes open-vocabulary record noun phrases and container locations ONLY when anchored to a parsed extraction/drill-down. */
export function consumeOpenRecordPhrases(
  text: string,
  segments: readonly ClauseSegment[],
  mask: boolean[],
  options: { readonly allowMainFind?: boolean } = {}
): void {
  for (const seg of segments) {
    // 1. Safe UI availability conditionals & procedural phrases.
    for (const re of [SAFE_CONDITIONAL_RE, SAFE_EXTRA_GLUE_RE, POSSESSIVE_CONTAINER_RE, LISTED_UNDER_PROPER_RE]) {
      for (const m of seg.text.matchAll(re)) {
        if (m.index === undefined) continue;
        markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
      }
    }
    if (options.allowMainFind === true) {
      for (const m of seg.text.matchAll(FIND_MAIN_CONTAINER_RE)) {
        if (m.index === undefined) continue;
        markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
      }
    }

    // 2. Prepositional container phrase ending in a general UI/document container noun.
    for (const m of seg.text.matchAll(PREP_CONTAINER_RE)) {
      if (m.index === undefined || m[1] === undefined) continue;
      const tokens = m[1].split(/\s+/u);
      const lastLower = (tokens[tokens.length - 1] ?? "").toLowerCase();
      if (!CONTAINER_NOUN_WORDS.has(lastLower)) continue;
      if (tokens.some((tok) => OPEN_OBJ_FORBIDDEN_WORDS.has(tok.toLowerCase()))) continue;
      markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
    }

    // 3. Direct-object open noun phrase after an extraction/return/keep/browse/inspect verb.
    for (const verbMatch of seg.text.matchAll(OPEN_OBJ_VERB_RE)) {
      if (verbMatch.index === undefined) continue;
      const verbStart = seg.start + verbMatch.index;
      const verbEnd = verbStart + verbMatch[0].length;
      const after = seg.text.slice(verbMatch.index + verbMatch[0].length);
      const tokenMatches = [...after.matchAll(/[A-Za-z0-9'’/-]+/gu)];
      if (tokenMatches.length === 0) continue;

      let contentCount = 0;
      let sawForbidden = false;
      const pendingRanges: TextRange[] = [];
      for (let idx = 0; idx < tokenMatches.length; idx += 1) {
        const tm = tokenMatches[idx]!;
        if (tm.index === undefined) break;
        const word = tm[0];
        const lower = word.toLowerCase().replace(/^['"]|['"]$/gu, "");
        if (OPEN_OBJ_FORBIDDEN_WORDS.has(lower)) {
          sawForbidden = true;
          break;
        }
        if (lower === "listed") {
          const nextWord = tokenMatches[idx + 1]?.[0]?.toLowerCase();
          if (nextWord === undefined || /^(?:in|on|under|at|across|from)$/u.test(nextWord)) break;
        }
        if (lower === "and" || lower === "or") {
          const nextWord = tokenMatches[idx + 1]?.[0]?.toLowerCase();
          if (
            nextWord === undefined ||
            OPEN_OBJ_CONJ_STOP_AFTER_RE.test(nextWord) ||
            OPEN_OBJ_FORBIDDEN_WORDS.has(nextWord) ||
            OPEN_OBJ_STOP_WORDS.has(nextWord) ||
            contentCount === 0
          ) {
            break;
          }
          const absStart = verbEnd + tm.index;
          pendingRanges.push([absStart, absStart + word.length]);
          continue;
        }
        if (OPEN_OBJ_STOP_WORDS.has(lower)) break;
        // Skip glue/quantifiers without counting them as noun words.
        const isQuantOrDet =
          /^(?:the|a|an|both|all|every|each|only|just|first|top|next|last|matching|listed|displayed|visible|resulting|rendered|current|main|primary|linked|dedicated|individual|remaining|daily|upcoming|ranked|\d+)$/u.test(
            lower
          );
        const absStart = verbEnd + tm.index;
        const absEnd = absStart + word.length;
        if (!isQuantOrDet) {
          contentCount += 1;
          if (contentCount > 6) break;
        }
        pendingRanges.push([absStart, absEnd]);
      }
      if (!sawForbidden && pendingRanges.length > 0 && contentCount > 0) {
        markRangeConsumed(mask, verbStart, verbEnd);
        for (const [s, e] of pendingRanges) markRangeConsumed(mask, s, e);
      }
    }
  }

  // Ensure any trailing parentheticals inside already-anchored extraction prompts are checked.
  consumeSafeParentheticals(text, mask);
}

/** Returns true when a leading clause starts with a navigation/find/locate verb. */
export function startsWithNavOrLocateVerb(text: string): boolean {
  return LEADING_FIND_OPEN_RE.test(text);
}
