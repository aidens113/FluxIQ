import type {
  ConditionClause,
  ExtractDataGoalSpec,
  FactAtom,
  FactTerm,
  GoalSpec
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  computeResidualCoverage,
  createSpanMask,
  markRangeConsumed,
  markRangesConsumed,
  splitGoalClauses,
  type ClauseSegment
} from "./clause-splitter.ts";
import { requestsUnboundedBatches } from "./extraction-parser.ts";
import { tryCompileForEachGoal, type MultiClauseCompilationOutcome } from "./for-each-compiler.ts";
import { extractSectionTargetDetails, DEFAULT_EXTRACTION_FIELDS, ENGLISH_GOAL_PATTERNS as P } from "./intent-patterns.ts";
import {
  consumeOpenRecordPhrases,
  consumeSafeParentheticals,
  parseFacetFilterClause,
  parseImperativeSortOption,
  parseSelectToViewClause,
  stripExpandedSearchClause
} from "./syntax-coverage.ts";
import type { ParsedGoalConstraints } from "./types.ts";

export type { MultiClauseCompilationOutcome } from "./for-each-compiler.ts";

const EXTRACT_STAGE_VERB_RE =
  /\b(?:extract(?:ing)?|list(?:ing)?|collect(?:ing)?|read(?:ing)?|fetch(?:ing)?|export(?:ing)?|gather(?:ing)?|scrape|dump|pull|grab|show|retrieve|display|get|return(?:ing)?|give|provide|output(?:ting)?|report(?:ing)?|capture|capturing|compile|compiling|browse|browsing|inspect(?:ing)?|keep(?:ing)?)\b/giu;

const RECORD_STAGE_NOUN_RE =
  /\b(?:records?|items?|products?|entries|entry|rows?|listings?|cards?|tiles?|blocks?|results?|table|grid|directory|catalog|incidents?|orders?|users?|members?|accounts?|articles?|posts?|stories|story|papers?|missions?|repos?|repositories|repository|packages?|crates?|questions?|books?|methods?|quests?|threads?|topics?|submissions?|links?|projects?|releases?|issues?|comments?|reviews?|offers?|deals?|guides?|libraries|library|files?|data|jobs?|roles?|positions?|openings?|faculty|apartments?|rentals?|propert(?:y|ies)|vehicles?|auctions?|shoes?|games?|models?|compan(?:y|ies)|employers?)\b/giu;

const NAV_SOURCE_MODIFIER_RE =
  /\bfrom\s+(?:the\s+)?(?:(?:top|bottom|left|right|side|sidebar|main|primary|secondary|header|footer|global|site|local|upper|lower)\s+)?(?:nav(?:igation)?|[A-Z][a-zA-Z0-9_-]*)(?:\s+(?:bar|menu|rail|list|strip|header|panel|area|page))?\b/gu;

const SEARCH_SCOPE_MODIFIER_RE =
  /\bin\s+(?:the\s+)?(all\s+fields?|any\s+fields?|full\s+text|title|abstract|body|description|summary|subject|author|authors|name|names|tags?|metadata|content|everything)(?:\s+field|\s+scope|\s+mode|\s+only)?\b/iu;

const EXTRACT_STRUCTURAL_MODIFIERS = new Set([
  "top", "main", "primary", "repeating", "matching", "linked", "front",
  "search", "result", "results", "listed", "displayed", "visible",
  "rendered", "current", "individual", "latest", "newest", "popular",
  "featured", "recent", "instance", "opening", "summary",
  "remote", "hybrid", "onsite", "on-site", "commercial", "residential",
  "rental", "apartment", "faculty", "job", "live", "active", "upcoming", "verified"
]);

const MODIFIER_FORBIDDEN_WORDS = new Set([
  "not", "no", "never", "without", "excluding", "email", "send", "notify",
  "delete", "remove", "publish", "deploy", "submit", "buy", "purchase",
  "compare", "compute", "calculate", "average", "sum", "exceed", "survived"
]);

const KEEPING_INTRO_RE = /\bkeeping(?:\s+([a-z][a-z0-9_-]*))?/giu;

const RECORD_NOUN_TOKEN_SET = new Set([
  "record", "records", "item", "items", "product", "products", "entry", "entries",
  "row", "rows", "listing", "listings", "card", "cards", "tile", "tiles",
  "block", "blocks", "result", "results", "table", "grid", "directory",
  "catalog", "incident", "incidents", "order", "orders", "user", "users",
  "member", "members", "account", "accounts", "article", "articles", "post",
  "posts", "story", "stories", "paper", "papers", "mission", "missions",
  "repo", "repos", "repository", "repositories", "package", "packages",
  "crate", "crates", "question", "questions", "book", "books", "method",
  "methods", "quest", "quests", "thread", "threads", "topic", "topics",
  "submission", "submissions", "link", "links", "project", "projects",
  "release", "releases", "issue", "issues", "comment", "comments", "review",
  "reviews", "offer", "offers", "deal", "deals", "guide", "guides", "library",
  "libraries", "file", "files", "data",
  "job", "jobs", "role", "roles", "position", "positions", "opening", "openings",
  "faculty", "apartment", "apartments", "rental", "rentals", "property", "properties",
  "vehicle", "vehicles", "auction", "auctions", "shoe", "shoes", "game", "games",
  "model", "models", "company", "companies", "employer", "employers"
]);

const NAV_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to|locate|find)\b/iu;

const SEARCH_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:run\s+a\s+(?:quick\s+)?search\s+for|search(?:\s+or\s+filter)?(?:\s+(?:the\s+)?(?:[a-zA-Z0-9.-]+\s+){1,4}for|\s+for)?|look\s*up|lookup|query|use\s+(?:the\s+)?[^,;]{1,42}?\s+search\s+(?:box|bar|field|input)\s+to\s+(?:look\s*up|search))/iu;

const TABLE_FIND_CLAUSE_RE =
  /\b(?:find|locate)\s+(?:the\s+)?(?:([a-zA-Z0-9][a-zA-Z0-9\s-]{1,40}?)\s+)?(?:table|grid)\b/giu;

const FILTER_PREFIX_RE = /\bfilter(?:ing|ed)?(?:\s+(?:to|by|for|only))?\b/giu;

const TRIAGE_CLAUSE_RE = /\b(?:flag|triage|escalate)\b(?:\s+(?:urgent|critical|flagged|matching|high[- ]priority|these|those|the|all))?(?:\s+(?:incidents?|items?|records?|entries|rows?|alerts?|issues?|cases?))?/giu;

const VAGUE_COLUMNS_ON_RE =
  /\b(?:provide|give|return|extract|include|show|output)\s+columns?\s+(?:of\s+data\s+)?(?:on|for|about)\s+[^:;\n.,]+/giu;

const parseImperativeSortClause = parseImperativeSortOption;

function buildSearchStep(params: {
  readonly query: string;
  readonly siteHint?: string;
  readonly searchScope?: string;
}): GoalSpec {
  const bindings: Record<string, JsonValue> = {
    searchQuery: params.query,
    targetQuery: params.query
  };
  if (params.siteHint !== undefined) bindings.siteHint = params.siteHint;
  if (params.searchScope !== undefined) bindings.searchScope = params.searchScope;
  return {
    id: "english.search_catalog",
    kind: "achieve_facts",
    facts: [clause(atom("view_state", lit("search_results")))],
    inputBindings: bindings
  };
}

function buildNavigateStep(params: {
  readonly section: string;
  readonly label: string;
  readonly siteHint?: string;
  readonly sectionLabel?: string;
}): GoalSpec {
  const bindings: Record<string, JsonValue> = {
    navCategory: params.label,
    targetQuery: params.label,
    targetSection: params.section
  };
  if (params.siteHint !== undefined) bindings.siteHint = params.siteHint;
  if (params.sectionLabel !== undefined) bindings.sectionLabel = params.sectionLabel;
  return {
    id: "english.navigate_section",
    kind: "achieve_facts",
    facts: [clause(atom("view_state", lit(params.section)))],
    inputBindings: bindings
  };
}

function buildSortStep(params: {
  readonly sortOption: string;
  readonly sortDirection?: "asc" | "desc";
}): GoalSpec {
  const bindings: Record<string, JsonValue> = {
    sortOption: params.sortOption
  };
  if (params.sortDirection !== undefined) bindings.sortDirection = params.sortDirection;
  return {
    id: "english.sort_results",
    kind: "achieve_facts",
    facts: [clause(atom("view_state", lit("sorted_results")))],
    inputBindings: bindings
  };
}

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function variable(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function buildTail(
  bindings: Readonly<Record<string, JsonValue>>,
  forbiddenActions: readonly string[],
  goalHash?: string
): { readonly inputBindings?: Record<string, JsonValue>; readonly sourceTextHash?: string } {
  const merged: Record<string, JsonValue> = { ...bindings };
  if (forbiddenActions.length > 0) {
    merged.forbidLasting = true;
    merged.forbiddenActions = [...forbiddenActions];
  }
  return {
    ...(Object.keys(merged).length > 0 ? { inputBindings: merged } : {}),
    ...(goalHash !== undefined ? { sourceTextHash: goalHash } : {})
  };
}

function buildFilterStep(params: {
  readonly facet: string;
  readonly optional: boolean;
}): GoalSpec {
  return {
    id: "english.filter_results",
    kind: "achieve_facts",
    facts: [clause(atom("view_state", lit("filtered_results")))],
    inputBindings: {
      filterOption: params.facet,
      ...(params.optional ? { optional: true } : {})
    }
  };
}

function stripSearchPrefixInClause(
  segment: ClauseSegment
): { readonly siteHint?: string; readonly query: string; readonly searchScope?: string; readonly filterHint?: string } | undefined {
  const expanded = stripExpandedSearchClause(segment.text);
  if (expanded === undefined) return undefined;
  return {
    query: expanded.query,
    ...(expanded.searchScope !== undefined ? { searchScope: expanded.searchScope } : {}),
    ...(expanded.filterHint !== undefined ? { filterHint: expanded.filterHint } : {})
  };
}

function singularStem(word: string): string {
  const lower = word.toLowerCase();
  if (/^[a-z]{2,}ies$/u.test(lower)) return `${lower.slice(0, -3)}y`;
  if (/^[a-z]{2,}(?:sses|xes|zes|ches|shes)$/u.test(lower)) return lower.slice(0, -2);
  if (/^[a-z]{2,}s$/u.test(lower)) return lower.slice(0, -1);
  return lower;
}

function collectContextTokens(
  parsed: ParsedGoalConstraints,
  extraPhrases: readonly string[]
): Set<string> {
  const tokens = new Set<string>();
  const addPhrase = (phrase: string | undefined): void => {
    if (phrase === undefined) return;
    for (const tok of phrase.toLowerCase().split(/[^a-z0-9]+/u)) {
      if (tok.length >= 2 && !MODIFIER_FORBIDDEN_WORDS.has(tok)) {
        tokens.add(tok);
        tokens.add(singularStem(tok));
      }
    }
  };
  addPhrase(parsed.siteHint);
  addPhrase(parsed.sourceHint);
  if (typeof parsed.inputBindings.targetQuery === "string") addPhrase(parsed.inputBindings.targetQuery);
  if (typeof parsed.inputBindings.searchQuery === "string") addPhrase(parsed.inputBindings.searchQuery);
  if (typeof parsed.inputBindings.navCategory === "string") addPhrase(parsed.inputBindings.navCategory);
  if (typeof parsed.inputBindings.sectionLabel === "string") addPhrase(parsed.inputBindings.sectionLabel);
  for (const extra of extraPhrases) addPhrase(extra);
  return tokens;
}

function consumeExtractionModifiersInSegment(
  seg: ClauseSegment,
  mask: boolean[],
  contextTokens: ReadonlySet<string>
): void {
  const wordMatches = [...seg.text.matchAll(/[A-Za-z0-9_-]+/gu)];
  const isContextMatch = (word: string): boolean => {
    const lower = word.toLowerCase();
    if (MODIFIER_FORBIDDEN_WORDS.has(lower)) return false;
    return contextTokens.has(lower) || contextTokens.has(singularStem(lower));
  };
  const isModifierWord = (word: string): boolean => {
    const lower = word.toLowerCase();
    if (MODIFIER_FORBIDDEN_WORDS.has(lower)) return false;
    return EXTRACT_STRUCTURAL_MODIFIERS.has(lower) || isContextMatch(lower);
  };
  for (let i = 0; i < wordMatches.length; i += 1) {
    const m = wordMatches[i]!;
    if (m.index === undefined) continue;
    const tok = m[0];
    const lowerTok = tok.toLowerCase();
    const isRecordNoun = RECORD_NOUN_TOKEN_SET.has(lowerTok);
    const prevWordLower = i > 0 ? wordMatches[i - 1]?.[0]?.toLowerCase() : undefined;
    const isContextDirectObject =
      isContextMatch(lowerTok) &&
      (prevWordLower === "extract" || prevWordLower === "list" || prevWordLower === "collect" || prevWordLower === "return" || prevWordLower === "every" || prevWordLower === "each" || prevWordLower === "all");
    if (isContextDirectObject) {
      markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + tok.length);
    }
    if (!isRecordNoun && !isContextDirectObject) continue;
    // Walk backwards across contiguous structural or context-echoed modifiers directly preceding a record noun.
    for (let j = i - 1; j >= 0 && i - j <= 4; j -= 1) {
      const prev = wordMatches[j]!;
      if (prev.index === undefined) break;
      const prevWord = prev[0];
      const prevWordLower = prevWord.toLowerCase();
      if (prevWordLower === "the" || prevWordLower === "a" || prevWordLower === "an") {
        continue;
      }
      if ((prevWordLower === "or" || prevWordLower === "and") && j > 0 && isModifierWord(wordMatches[j - 1]![0])) {
        markRangeConsumed(mask, seg.start + prev.index, seg.start + prev.index + prevWord.length);
        continue;
      }
      if (!isModifierWord(prevWord)) break;
      markRangeConsumed(mask, seg.start + prev.index, seg.start + prev.index + prevWord.length);
    }
  }
}

function shouldAttemptMultiClauseExtraction(
  primaryText: string,
  parsed: ParsedGoalConstraints
): boolean {
  if (
    parsed.batchLimit !== undefined ||
    parsed.dedupeBy !== undefined ||
    parsed.preserveOrder !== undefined ||
    parsed.sourceHint !== undefined ||
    parsed.filterExpr?.kind === "or" ||
    parsed.filterExpr?.kind === "not" ||
    (parsed.filterExpr?.kind === "predicate" && parsed.filterExpr.unit !== undefined) ||
    (parsed.filterExpr?.kind === "and" &&
      parsed.filterExpr.exprs.some(
        (expr) =>
          expr.kind !== "predicate" ||
          (expr.field !== "price" && expr.field !== "rating" && expr.field !== "available" && expr.field !== "date")
      ))
  ) {
    return true;
  }
  if (parsed.explicitFields !== undefined) return true;
  if (VAGUE_COLUMNS_ON_RE.test(primaryText)) {
    VAGUE_COLUMNS_ON_RE.lastIndex = 0;
    return true;
  }
  VAGUE_COLUMNS_ON_RE.lastIndex = 0;
  return P.extractVerb.test(primaryText) && P.recordNoun.test(primaryText);
}

/**
 * Attempts deterministic multi-clause compilation (`nav -> search -> sort -> extract`,
 * `for_each` drill-downs, latched `sequence`) guarded by a strict fail-closed residual
 * coverage gate so no unhandled clause/verb/predicate is ever dropped silently.
 */
export function tryCompileMultiClauseGoal(
  primaryText: string,
  parsed: ParsedGoalConstraints,
  goalHash?: string
): MultiClauseCompilationOutcome | undefined {
  // 1. Check drill-down (`for_each`) patterns before generic navigation/extract clauses.
  const forEachOutcome = tryCompileForEachGoal(primaryText, parsed, goalHash);
  if (forEachOutcome !== undefined) return forEachOutcome;

  if (!shouldAttemptMultiClauseExtraction(primaryText, parsed)) return undefined;

  // Reject unenumerated "provide columns of data on every account owner" instead of guessing fields.
  const hasVagueCols = VAGUE_COLUMNS_ON_RE.test(primaryText);
  VAGUE_COLUMNS_ON_RE.lastIndex = 0;
  if (hasVagueCols && parsed.explicitFields === undefined) {
    return {
      matched: false,
      reason: "Instruction requests columns without specifying which columns to extract.",
      unresolvedPhrases: [primaryText]
    };
  }

  const mask = createSpanMask(primaryText.length);
  markRangesConsumed(mask, parsed.consumedRanges);

  const segments = splitGoalClauses(primaryText, 0);
  const steps: GoalSpec[] = [];
  const pendingSorts: ReturnType<typeof parseImperativeSortClause>[] = [];
  const intents: string[] = [];
  const trace: string[] = [...parsed.trace];
  const extraContextPhrases: string[] = [];
  let sourceHint = parsed.sourceHint;
  let sawExtract = parsed.explicitFields !== undefined;
  let sawTriage = false;
  let sawFilterStep = false;

  for (const seg of segments) {
    // Capture imperative UI sort clauses even when `extraction-parser.ts` already marked the span consumed.
    const imperativeSort = parseImperativeSortClause(seg.text);
    if (imperativeSort !== undefined && mask.slice(seg.start, seg.end).every(Boolean)) {
      pendingSorts.push(imperativeSort);
      continue;
    }

    // Check if the entire clause is already consumed by extraction/filter directives.
    const segRangeUnconsumed = mask.slice(seg.start, seg.end).some((v) => !v);
    if (!segRangeUnconsumed) continue;

    // 0. Overlay/modal dismissal precondition clause (handled automatically by L2 blocking-overlay rules).
    if (
      P.dismissVerb.test(seg.text) &&
      P.overlayNoun.test(seg.text) &&
      !SEARCH_CLAUSE_RE.test(seg.text) &&
      !P.extractVerb.test(seg.text)
    ) {
      markRangeConsumed(mask, seg.start, seg.end);
      trace.push("stage:dismiss_overlay_precondition");
      continue;
    }

    // 1. Search clause (e.g. `search for 'agent framework' in All fields`, `search journals for 'ml'`).
    if (SEARCH_CLAUSE_RE.test(seg.text)) {
      const searchParsed = stripSearchPrefixInClause(seg);
      if (searchParsed !== undefined) {
        const site = searchParsed.siteHint ?? parsed.siteHint;
        if (searchParsed.searchScope !== undefined) {
          trace.push(`stage:searchScope=${searchParsed.searchScope}`);
        }
        steps.push(buildSearchStep({
          query: searchParsed.query,
          ...(site !== undefined ? { siteHint: site } : {}),
          ...(searchParsed.searchScope !== undefined ? { searchScope: searchParsed.searchScope } : {})
        }));
        intents.push("search_catalog");
        if (searchParsed.filterHint !== undefined) {
          steps.push(buildFilterStep({ facet: searchParsed.filterHint, optional: false }));
          intents.push("filter_results");
          trace.push(`stage:filter_results("${searchParsed.filterHint}")`);
        }
        extraContextPhrases.push(searchParsed.query);
        trace.push(`stage:search_catalog("${searchParsed.query}")`);
        markRangeConsumed(mask, seg.start, seg.end);
        continue;
      }
      // If `targetQuery` was already extracted by `constraint-parser.ts`, emit step and consume search scope modifier.
      if (typeof parsed.inputBindings.targetQuery === "string" && parsed.inputBindings.targetQuery.length > 0) {
        let searchScope: string | undefined;
        const scopeMatch = SEARCH_SCOPE_MODIFIER_RE.exec(seg.text);
        if (scopeMatch?.index !== undefined && scopeMatch[1] !== undefined) {
          searchScope = scopeMatch[1].trim().toLowerCase().replace(/\s+/gu, "_");
          trace.push(`stage:searchScope=${searchScope}`);
          markRangeConsumed(mask, seg.start + scopeMatch.index, seg.start + scopeMatch.index + scopeMatch[0].length);
        }
        if (!intents.includes("search_catalog")) {
          steps.push(buildSearchStep({
            query: parsed.inputBindings.targetQuery,
            ...(parsed.siteHint !== undefined ? { siteHint: parsed.siteHint } : {}),
            ...(searchScope !== undefined ? { searchScope } : {})
          }));
          intents.push("search_catalog");
          extraContextPhrases.push(parsed.inputBindings.targetQuery);
          trace.push(`stage:search_catalog("${parsed.inputBindings.targetQuery}")`);
        }
        const trailingLeftover = seg.text.slice(0).trim();
        const expandedHere = stripExpandedSearchClause(trailingLeftover);
        if (expandedHere !== undefined) {
          markRangeConsumed(mask, seg.start + expandedHere.matchStart, seg.start + expandedHere.matchEnd);
        }
      }
      continue;
    }

    // 1b. Facet filter / narrow clause (`filter to Public Domain artworks if the filter control is available`).
    // Skip stock/availability phrases already compiled into structured `available == true/false` constraints.
    const facetClause = parseFacetFilterClause(seg.text);
    if (
      facetClause !== undefined &&
      !/\b(?:in[- ]stock|out[- ]of[- ]stock|available|unavailable)\b/iu.test(facetClause.facet)
    ) {
      steps.push(buildFilterStep({ facet: facetClause.facet, optional: facetClause.optional }));
      intents.push("filter_results");
      sawFilterStep = true;
      trace.push(`stage:filter_results("${facetClause.facet}"${facetClause.optional ? ",optional" : ""})`);
      markRangeConsumed(mask, seg.start + facetClause.matchStart, seg.start + facetClause.matchEnd);
      continue;
    }

    // 1c. Select-to-view clause (`select California to view its parks`).
    const selectClause = parseSelectToViewClause(seg.text);
    if (selectClause !== undefined) {
      steps.push(buildNavigateStep({
        section: selectClause.section,
        label: selectClause.target,
        ...(parsed.siteHint !== undefined ? { siteHint: parsed.siteHint } : {})
      }));
      intents.push("navigate_section");
      extraContextPhrases.push(selectClause.target);
      trace.push(`stage:navigate_section(${selectClause.section},"${selectClause.target}")`);
      markRangeConsumed(mask, seg.start + selectClause.matchStart, seg.start + selectClause.matchEnd);
      continue;
    }

    // 2. Navigation clause (`open 'Show' (Show Label) section from the top navigation`, `open the Named Target article`).
    if (NAV_CLAUSE_RE.test(seg.text)) {
      const navDetails = extractSectionTargetDetails(seg.text);
      if (navDetails !== undefined) {
        const site = navDetails.siteHint ?? parsed.siteHint;
        steps.push(buildNavigateStep({
          section: navDetails.section,
          label: navDetails.label,
          ...(site !== undefined ? { siteHint: site } : {}),
          ...(navDetails.sectionLabel !== undefined ? { sectionLabel: navDetails.sectionLabel } : {})
        }));
        intents.push("navigate_section");
        extraContextPhrases.push(navDetails.label);
        if (navDetails.sectionLabel !== undefined) {
          extraContextPhrases.push(navDetails.sectionLabel);
        }
        trace.push(`stage:navigate_section(${navDetails.section},"${navDetails.label}")`);
        markRangeConsumed(mask, seg.start + navDetails.matchStart, seg.start + navDetails.matchEnd);
        for (const navMod of seg.text.matchAll(NAV_SOURCE_MODIFIER_RE)) {
          if (navMod.index === undefined) continue;
          trace.push(`stage:navSource="${navMod[0].trim()}"`);
          markRangeConsumed(mask, seg.start + navMod.index, seg.start + navMod.index + navMod[0].length);
        }
        continue;
      }
    }

    // 3. Table/grid source hint clause (`find the table of crewed Apollo missions`).
    for (const m of seg.text.matchAll(TABLE_FIND_CLAUSE_RE)) {
      if (m.index === undefined) continue;
      if (m[1] !== undefined && sourceHint === undefined) {
        sourceHint = m[1].trim();
      }
      markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
    }

    // 4. Mark ONLY recognized extract verbs & record nouns inside `seg` — never wildcard unparsed predicates!
    let segHasExtractVerb = false;
    for (const m of seg.text.matchAll(EXTRACT_STAGE_VERB_RE)) {
      if (m.index === undefined) continue;
      const start = seg.start + m.index;
      const end = start + m[0].length;
      if (mask.slice(start, end).every(Boolean)) continue;
      segHasExtractVerb = true;
      markRangeConsumed(mask, start, end);
    }
    if (segHasExtractVerb) sawExtract = true;

    for (const m of seg.text.matchAll(RECORD_STAGE_NOUN_RE)) {
      if (m.index === undefined) continue;
      const start = seg.start + m.index;
      const end = start + m[0].length;
      if (mask.slice(start, end).every(Boolean)) continue;
      if (sawExtract || parsed.filterExpr !== undefined || parsed.hasFilterClause) {
        markRangeConsumed(mask, start, end);
      }
    }

    // 4b. Structural & context-echoed modifiers directly preceding a record noun inside extract/filter clauses.
    if (sawExtract || parsed.filterExpr !== undefined || parsed.hasFilterClause) {
      const ctxTokens = collectContextTokens(
        { ...parsed, ...(sourceHint !== undefined ? { sourceHint } : {}) },
        extraContextPhrases
      );
      consumeExtractionModifiersInSegment(seg, mask, ctxTokens);
    }

    // 5. Mark `filter to`/`filter by`/`keeping <items>` prefix only when a filter predicate/constraint was actually parsed.
    if (parsed.filterExpr !== undefined || parsed.constraints.length > 0) {
      const ctxTokensForKeeping = collectContextTokens(
        { ...parsed, ...(sourceHint !== undefined ? { sourceHint } : {}) },
        extraContextPhrases
      );
      for (const m of seg.text.matchAll(FILTER_PREFIX_RE)) {
        if (m.index === undefined) continue;
        sawFilterStep = true;
        markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
      }
      for (const m of seg.text.matchAll(KEEPING_INTRO_RE)) {
        if (m.index === undefined) continue;
        const nounWord = m[1]?.toLowerCase();
        const consumeNoun =
          nounWord !== undefined &&
          !MODIFIER_FORBIDDEN_WORDS.has(nounWord) &&
          (RECORD_NOUN_TOKEN_SET.has(nounWord) ||
            EXTRACT_STRUCTURAL_MODIFIERS.has(nounWord) ||
            ctxTokensForKeeping.has(nounWord) ||
            ctxTokensForKeeping.has(singularStem(nounWord)));
        const keepEnd = consumeNoun
          ? seg.start + m.index + m[0].length
          : seg.start + m.index + "keeping".length;
        sawFilterStep = true;
        markRangeConsumed(mask, seg.start + m.index, keepEnd);
      }
    }

    // 6. Triage follow-up clause (`and flag urgent incidents`), never matching an already-consumed column name like `flag`.
    for (const m of seg.text.matchAll(TRIAGE_CLAUSE_RE)) {
      if (m.index === undefined) continue;
      const start = seg.start + m.index;
      const end = start + m[0].length;
      if (mask.slice(start, end).every(Boolean)) continue;
      sawTriage = true;
      markRangeConsumed(mask, start, end);
    }
  }

  // Also ensure `targetQuery` extracted globally (when its clause got split awkwardly) produces a search step.
  if (
    typeof parsed.inputBindings.targetQuery === "string" &&
    parsed.inputBindings.targetQuery.length > 0 &&
    !intents.includes("search_catalog")
  ) {
    const scopeFromBindings =
      typeof parsed.inputBindings.searchScope === "string" ? parsed.inputBindings.searchScope : undefined;
    steps.unshift(buildSearchStep({
      query: parsed.inputBindings.targetQuery,
      ...(parsed.siteHint !== undefined ? { siteHint: parsed.siteHint } : {}),
      ...(scopeFromBindings !== undefined ? { searchScope: scopeFromBindings } : {})
    }));
    intents.unshift("search_catalog");
    trace.push(`stage:search_catalog("${parsed.inputBindings.targetQuery}")`);
    if (typeof parsed.inputBindings.filterHint === "string" && parsed.inputBindings.filterHint.length > 0 && !intents.includes("filter_results")) {
      steps.splice(1, 0, buildFilterStep({ facet: parsed.inputBindings.filterHint, optional: false }));
      intents.splice(1, 0, "filter_results");
      trace.push(`stage:filter_results("${parsed.inputBindings.filterHint}")`);
    }
  }

  // Emit latched UI sort steps after search/nav and before extract_data.
  const hasPrecedingNavOrSearch =
    intents.includes("search_catalog") || intents.includes("navigate_section") || intents.includes("filter_results");
  for (const sortSpec of pendingSorts) {
    if (sortSpec === undefined) continue;
    if (hasPrecedingNavOrSearch || sortSpec.hasExplicitTarget) {
      steps.push(buildSortStep({
        sortOption: sortSpec.rawOption,
        ...(sortSpec.direction !== undefined ? { sortDirection: sortSpec.direction } : {})
      }));
      intents.push("sort_results");
      trace.push(
        `stage:sort_results("${sortSpec.rawOption}"${sortSpec.direction !== undefined ? `,${sortSpec.direction}` : ""}${sortSpec.optional ? ",optional" : ""})`
      );
    }
  }

  // Check if any extract verb/noun appeared inside primaryText where already partially consumed.
  if (!sawExtract && P.extractVerb.test(primaryText) && P.recordNoun.test(primaryText)) {
    sawExtract = true;
  }
  if (!sawExtract) return undefined;

  // Consume open-vocabulary record noun phrases, container phrases, and safe parentheticals
  // ONLY when anchored to a valid extraction target (explicit columns, filter, policy, or sort).
  const hasExtractionAnchor =
    parsed.explicitFields !== undefined ||
    parsed.filterExpr !== undefined ||
    parsed.extractionPolicy !== undefined ||
    parsed.sortSpec !== undefined ||
    parsed.rowLimit !== undefined ||
    parsed.batchLimit !== undefined;
  if (hasExtractionAnchor) {
    consumeOpenRecordPhrases(primaryText, segments, mask);
  } else {
    consumeSafeParentheticals(primaryText, mask);
  }

  // FAIL-CLOSED RESIDUAL COVERAGE GATE: refuse to silently return `ok: true` with dropped clauses!
  const residual = computeResidualCoverage(primaryText, mask);
  if (!residual.covered) {
    return {
      matched: false,
      reason: `Unhandled clause(s) or predicate(s) cannot be compiled losslessly: ${residual.unresolvedPhrases.join("; ")}.`,
      unresolvedPhrases: residual.unresolvedPhrases
    };
  }

  const fields =
    parsed.explicitFields !== undefined ? [...parsed.explicitFields] : [...DEFAULT_EXTRACTION_FIELDS];
  const defaultSingleBatch =
    parsed.batchLimit === undefined &&
    parsed.rowLimit === undefined &&
    !requestsUnboundedBatches(primaryText);
  const mergedPolicy = {
    ...(parsed.extractionPolicy ?? {}),
    ...(defaultSingleBatch ? { batchLimit: 1 } : {}),
    ...(sourceHint !== undefined ? { sourceHint } : {})
  };
  const hasExplicitPolicy =
    parsed.extractionPolicy !== undefined || sourceHint !== undefined;
  const hasPolicy = Object.keys(mergedPolicy).length > 0;

  // Preserve `select` with `orderBy`/`direction`/`limit` — never putting `batchLimit` in `select.limit`.
  const extractGoal: ExtractDataGoalSpec = {
    id: "english.extract_records",
    kind: "extract_data",
    fields,
    ...(parsed.constraints.length > 0 ? { constraints: [...parsed.constraints] } : {}),
    ...(parsed.filterExpr !== undefined ? { filter: parsed.filterExpr } : {}),
    ...(hasPolicy ? { extraction: mergedPolicy } : {}),
    ...(parsed.select !== undefined ? { select: parsed.select } : {})
  };
  steps.push(extractGoal);
  intents.push("extract_records");
  trace.push("frame:extract_records");

  if (sawTriage) {
    steps.push({
      id: "english.triage_item",
      kind: "achieve_facts",
      facts: [clause(atom("node_attr", variable("banner", "nodeId"), lit("status"), lit("triaged")))]
    });
    intents.push("triage_item");
    trace.push("stage:triage_item");
  }

  const isComposed =
    steps.length > 1 ||
    sawFilterStep ||
    parsed.hasFilterClause ||
    parsed.hasSortClause ||
    parsed.constraints.length > 0 ||
    parsed.filterExpr !== undefined ||
    hasExplicitPolicy ||
    parsed.select !== undefined;

  const sequenceTailBindings: Record<string, JsonValue> = {};
  for (const [key, val] of Object.entries(parsed.inputBindings)) {
    if (
      steps.length > 1 &&
      (key === "targetQuery" ||
        key === "searchQuery" ||
        key === "searchScope" ||
        key === "filterHint" ||
        key === "targetSection" ||
        key === "sectionLabel" ||
        key === "navCategory" ||
        key === "sortOption" ||
        key === "sortDirection")
    ) {
      continue;
    }
    sequenceTailBindings[key] = val;
  }
  const tail = buildTail(sequenceTailBindings, parsed.forbiddenActions, goalHash);

  if (steps.length === 1) {
    return {
      matched: true,
      goal: { ...extractGoal, ...tail },
      confidence: isComposed ? "compositional" : "exact",
      intents,
      trace
    };
  }

  return {
    matched: true,
    goal: {
      id: sawTriage && steps.length === 2 ? "english.extract_and_triage" : "english.multi_stage",
      kind: "sequence",
      latchCompleted: true,
      steps,
      ...tail
    },
    confidence: "compositional",
    intents,
    trace
  };
}
