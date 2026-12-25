import type {
  ConditionClause,
  ExtractDataGoalSpec,
  FactAtom,
  FactTerm,
  ForEachGoalSpec,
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
import {
  DEFAULT_EXTRACTION_FIELDS,
  ENGLISH_GOAL_PATTERNS as P,
  extractSectionTargetDetails
} from "./intent-patterns.ts";
import type { ParsedGoalConstraints } from "./types.ts";

export type MultiClauseCompilationOutcome =
  | {
      readonly matched: true;
      readonly goal: GoalSpec;
      readonly confidence: "exact" | "compositional";
      readonly intents: readonly string[];
      readonly trace: readonly string[];
    }
  | {
      readonly matched: false;
      readonly reason?: string;
      readonly unresolvedPhrases?: readonly string[];
    };

const EXTRACT_STAGE_VERB_RE =
  /\b(?:extract|list|collect|read|fetch|export|gather|scrape|dump|pull|grab|show|retrieve|display|get|return|give|provide|output|report|capture|compile)\b/giu;

const RECORD_STAGE_NOUN_RE =
  /\b(?:records?|items?|products?|entries|entry|rows?|listings?|results?|table|grid|directory|catalog|incidents?|orders?|users?|members?|accounts?|articles?|posts?|stories|story|papers?|missions?|repos?|repositories|repository|packages?|crates?|questions?|books?|methods?|quests?|threads?|topics?|submissions?|links?|projects?|releases?|issues?|comments?|reviews?|offers?|deals?|guides?|libraries|library|files?|data)\b/giu;

const NAV_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to)\b/iu;

const SEARCH_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:search(?:\s+[a-zA-Z0-9.-]{1,24})?\s+for|search(?:\s+for)?|look\s*up|lookup|query)\b/iu;

const TABLE_FIND_CLAUSE_RE =
  /\b(?:find|locate)\s+(?:the\s+)?(?:([a-zA-Z0-9][a-zA-Z0-9\s-]{1,40}?)\s+)?(?:table|grid)\b/giu;

const FILTER_PREFIX_RE = /\bfilter(?:ing|ed)?(?:\s+(?:to|by|for|only))?\b/giu;

const TRIAGE_CLAUSE_RE = /\b(?:flag|triage|escalate)\b(?:\s+(?:urgent|critical|flagged|matching|high[- ]priority|these|those|the|all))?(?:\s+(?:incidents?|items?|records?|entries|rows?|alerts?|issues?|cases?))?/giu;

const VAGUE_COLUMNS_ON_RE =
  /\b(?:provide|give|return|extract|include|show|output)\s+columns?\s+(?:of\s+data\s+)?(?:on|for|about)\s+[^:;\n.,]+/giu;

const FOR_EACH_OPEN_TOP_RE =
  /\bopen\s+(?:the\s+)?(?:top|first)\s+(\d+)\s+([a-zA-Z][a-zA-Z0-9_\s-]{1,30}?)\s+(?:and(?:\s+then)?|then|,)\s+(?:extract|read|collect|get|grab|return|give|list|scrape|capture|retrieve|pull|fetch)\s+(.+)$/iu;

const FOR_EACH_PREFIX_RE =
  /\bfor\s+each\s+(?:of\s+the\s+)?(?:(?:top|first)\s+(\d+)\s+)?([a-zA-Z][a-zA-Z0-9_\s-]{1,30}?)\s*(?:,\s*|\s+)(?:open\s+(?:it|each|them|the\s+[a-z0-9_-]+|its\s+[a-z0-9_-]+)\s+(?:and(?:\s+then)?|then)\s+)?(?:extract|read|collect|get|grab|return|give|list|scrape|capture|retrieve|pull|fetch)\s+(.+)$/iu;

const FOR_EACH_EXTRACT_THEN_OPEN_RE =
  /\b(?:extract|list|collect|get|fetch|find)\s+(?:the\s+)?(?:top|first)\s+(\d+)\s+([a-zA-Z][a-zA-Z0-9_\s-]{1,30}?)\s*(?:,\s*|\s+)(?:and\s+)?then\s+open\s+(?:each|every|them|those|each\s+one)\s+(?:and(?:\s+then)?|then)\s+(?:extract|read|collect|get|grab|return|give|list|scrape|capture|retrieve|pull|fetch)\s+(.+)$/iu;

const EXTRACT_FIELD_STOP_RE =
  /(?:\.|!|\?|;|\b(?:from\s+(?:the\s+)?(?:first|next)|across\s+(?:the\s+)?(?:first|\d+)|deduplicat|dedup|sort(?:ed)?\s+by|order(?:ed)?\s+by|exclud(?:e|ing)|where|whose|and\s+(?:return|save|email|send|compare|compute|calculate|flag|triage|open|sort|filter))\b)/iu;

const FIELD_INVALID_WORDS = new Set([
  "and", "or", "the", "a", "an", "of", "in", "on", "to", "for", "with", "that",
  "which", "who", "whose", "where", "when", "if", "email", "send", "compare",
  "compute", "calculate", "open", "search", "buy", "purchase", "delete",
  "publish", "submit", "only", "filter", "sort", "limit", "columns", "fields",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "will", "would", "should", "could", "can", "may", "might",
  "must", "it", "its", "they", "them", "this", "these", "those", "from", "by",
  "as", "into", "onto", "about", "because", "before", "after", "also", "then",
  "just", "very", "please"
]);

const DEFAULT_FOR_EACH_SOURCE_FIELDS: readonly string[] = ["id", "title"];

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

function normalizeIdentifier(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]s$/u, "")
    .replace(/[^\w\s-]/gu, " ")
    .replace(/[\s-]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

function parseItemExtractFields(rawTail: string): {
  readonly fields: readonly string[];
  readonly optionalFields: readonly string[];
  readonly endLength: number;
} | undefined {
  // Strip optional leading possessive noun phrase ("each method's ", "their ", "its ").
  const prefixMatch = /^\s*(?:each\s+[a-z0-9_-]+['’]s|its|their|the|columns:?|fields:?|with\s+columns:?|with\s+fields:?)\s+/iu.exec(rawTail);
  const startOffset = prefixMatch !== null ? prefixMatch[0].length : 0;
  const afterPrefix = rawTail.slice(startOffset);
  const stopMatch = EXTRACT_FIELD_STOP_RE.exec(afterPrefix);
  const rawList = (stopMatch !== null ? afterPrefix.slice(0, stopMatch.index) : afterPrefix).replace(/[\s,]+$/u, "");
  if (rawList.trim().length === 0) return undefined;

  const fields: string[] = [];
  const optionalFields: string[] = [];
  const seen = new Set<string>();
  const parts = rawList.split(/\s*(?:,\s*(?:and\s+)?|,|\s+and\s+)\s*/iu);
  for (const part of parts) {
    const cleanedPart = part.trim();
    if (cleanedPart.length === 0) continue;
    const isOptional = /\(\s*(?:optional|if\s+present|if\s+available)\s*\)/iu.test(cleanedPart);
    const withoutNotes = cleanedPart.replace(/\([^)]*\)/gu, " ").replace(/\s+/gu, " ").trim();
    if (withoutNotes.length === 0 || /[<>!=@]/u.test(withoutNotes)) return undefined;
    const words = withoutNotes.toLowerCase().split(/\s+/u);
    if (words.some((w) => FIELD_INVALID_WORDS.has(w))) return undefined;
    const norm = normalizeIdentifier(withoutNotes);
    if (!/^[a-z][a-z0-9_]*$/u.test(norm)) return undefined;
    if (!seen.has(norm)) {
      seen.add(norm);
      fields.push(norm);
      if (isOptional) optionalFields.push(norm);
    }
  }
  if (fields.length === 0) return undefined;
  return { fields, optionalFields, endLength: startOffset + rawList.length };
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

function stripSearchPrefixInClause(
  segment: ClauseSegment
): { readonly siteHint?: string; readonly query: string } | undefined {
  const m =
    /^\s*(?:please\s+)?(?:search(?:\s+([a-zA-Z0-9.-]{1,24}))?\s+for|search(?:\s+for)?|look\s*up|lookup|query)\s+(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9][a-zA-Z0-9\s&+'/-]*))$/iu.exec(
      segment.text
    );
  if (m === null) return undefined;
  const query = (m[2] ?? m[3] ?? m[4] ?? "").trim();
  if (query.length === 0) return undefined;
  const site = m[1]?.trim();
  return {
    ...(site !== undefined && site.length > 0 ? { siteHint: site } : {}),
    query
  };
}

function extractLeadingStepsBeforeIndex(
  primaryText: string,
  stopIndex: number,
  globalSiteHint: string | undefined,
  mask: boolean[],
  intents: string[],
  trace: string[]
): GoalSpec[] {
  const steps: GoalSpec[] = [];
  if (stopIndex <= 0) return steps;
  const prefixSegments = splitGoalClauses(primaryText.slice(0, stopIndex), 0);
  for (const seg of prefixSegments) {
    if (SEARCH_CLAUSE_RE.test(seg.text)) {
      const parsedSearch = stripSearchPrefixInClause(seg);
      if (parsedSearch !== undefined) {
        const bindings: Record<string, JsonValue> = { targetQuery: parsedSearch.query };
        const site = parsedSearch.siteHint ?? globalSiteHint;
        if (site !== undefined) bindings.siteHint = site;
        steps.push({
          id: "english.search_catalog",
          kind: "achieve_facts",
          facts: [clause(atom("search_results_shown", lit(true)))],
          inputBindings: bindings
        });
        intents.push("search_catalog");
        trace.push(`stage:search_catalog("${parsedSearch.query}")`);
        markRangeConsumed(mask, seg.start, seg.end);
      }
      continue;
    }
    if (NAV_CLAUSE_RE.test(seg.text)) {
      const navDetails = extractSectionTargetDetails(seg.text);
      if (navDetails !== undefined) {
        const bindings: Record<string, JsonValue> = { targetSection: navDetails.section };
        if (navDetails.siteHint ?? globalSiteHint) {
          bindings.siteHint = (navDetails.siteHint ?? globalSiteHint)!;
        }
        if (navDetails.sectionLabel !== undefined) {
          bindings.sectionLabel = navDetails.sectionLabel;
        }
        steps.push({
          id: "english.navigate_section",
          kind: "achieve_facts",
          facts: [clause(atom("view_state", lit(navDetails.section)))],
          inputBindings: bindings
        });
        intents.push("navigate_section");
        trace.push(`stage:navigate_section(${navDetails.section})`);
        markRangeConsumed(mask, seg.start, seg.end);
      }
    }
  }
  return steps;
}

function tryCompileForEach(
  primaryText: string,
  parsed: ParsedGoalConstraints,
  goalHash: string | undefined
): MultiClauseCompilationOutcome | undefined {
  let match: RegExpExecArray | null = null;
  let patternKind: "open_top" | "for_each" | "extract_then_open" | undefined;
  for (const [kind, re] of [
    ["open_top", FOR_EACH_OPEN_TOP_RE],
    ["for_each", FOR_EACH_PREFIX_RE],
    ["extract_then_open", FOR_EACH_EXTRACT_THEN_OPEN_RE]
  ] as const) {
    const candidate = re.exec(primaryText);
    if (candidate !== null) {
      match = candidate;
      patternKind = kind;
      break;
    }
  }
  if (match === null || patternKind === undefined || match.index === undefined) return undefined;

  const limitRaw = match[1];
  const itemNounRaw = (match[2] ?? "").trim();
  const tailRaw = match[3] ?? "";
  const parsedItemFields = parseItemExtractFields(tailRaw);
  if (parsedItemFields === undefined) {
    return {
      matched: false,
      reason: "Drill-down instruction does not enumerate clear fields to extract per item.",
      unresolvedPhrases: [tailRaw.trim()]
    };
  }

  const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : parsed.rowLimit;
  const sourceHint = itemNounRaw.length > 0 ? itemNounRaw.toLowerCase() : undefined;
  const mask = createSpanMask(primaryText.length);
  markRangesConsumed(mask, parsed.consumedRanges);
  const intents: string[] = [];
  const trace: string[] = [...parsed.trace];

  const leadingSteps = extractLeadingStepsBeforeIndex(
    primaryText,
    match.index,
    parsed.siteHint,
    mask,
    intents,
    trace
  );

  // Mark the exact matched drill-down span up through the extracted field list.
  const tailOffset = match[0].lastIndexOf(tailRaw);
  const consumedEnd =
    tailOffset >= 0
      ? match.index + tailOffset + parsedItemFields.endLength
      : match.index + match[0].length;
  markRangeConsumed(mask, match.index, consumedEnd);

  const residual = computeResidualCoverage(primaryText, mask);
  if (!residual.covered) {
    return {
      matched: false,
      reason: `Unhandled clause(s) or predicate(s) cannot be compiled losslessly: ${residual.unresolvedPhrases.join("; ")}.`,
      unresolvedPhrases: residual.unresolvedPhrases
    };
  }

  const sourceExtraction: {
    rowLimit?: number;
    batchLimit?: number;
    sourceHint?: string;
    sort?: NonNullable<typeof parsed.sortSpec>;
  } = {};
  if (limit !== undefined && Number.isInteger(limit) && limit > 0) {
    sourceExtraction.rowLimit = limit;
  }
  if (parsed.batchLimit !== undefined) sourceExtraction.batchLimit = parsed.batchLimit;
  if (sourceHint !== undefined) sourceExtraction.sourceHint = sourceHint;
  if (parsed.sortSpec !== undefined) sourceExtraction.sort = { ...parsed.sortSpec };

  const sourceGoal: ExtractDataGoalSpec = {
    id: "english.for_each_source",
    kind: "extract_data",
    fields: [...DEFAULT_FOR_EACH_SOURCE_FIELDS],
    ...(parsed.filterExpr !== undefined ? { filter: parsed.filterExpr } : {}),
    ...(Object.keys(sourceExtraction).length > 0 ? { extraction: sourceExtraction } : {})
  };

  const itemGoal: ExtractDataGoalSpec = {
    id: "english.for_each_item",
    kind: "extract_data",
    fields: [...parsedItemFields.fields],
    ...(parsedItemFields.optionalFields.length > 0
      ? { extraction: { optionalFields: [...parsedItemFields.optionalFields] } }
      : {})
  };

  const forEachGoal: ForEachGoalSpec = {
    id: "english.for_each",
    kind: "for_each",
    source: sourceGoal,
    ...(limit !== undefined && Number.isInteger(limit) && limit > 0 ? { limit } : {}),
    itemGoal,
    returnToSource: true
  };
  intents.push("for_each_extract", "extract_records");
  trace.push(`frame:for_each(${sourceHint ?? "items"},limit=${String(limit ?? "all")},fields=${parsedItemFields.fields.join(",")})`);

  const tail = buildTail(
    parsed.siteHint !== undefined ? { siteHint: parsed.siteHint } : {},
    parsed.forbiddenActions,
    goalHash
  );

  if (leadingSteps.length === 0) {
    return {
      matched: true,
      goal: { ...forEachGoal, ...tail },
      confidence: "compositional",
      intents,
      trace
    };
  }

  return {
    matched: true,
    goal: {
      id: "english.multi_stage",
      kind: "sequence",
      latchCompleted: true,
      steps: [...leadingSteps, forEachGoal],
      ...tail
    },
    confidence: "compositional",
    intents,
    trace
  };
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
  const forEachOutcome = tryCompileForEach(primaryText, parsed, goalHash);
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
  const intents: string[] = [];
  const trace: string[] = [...parsed.trace];
  let sourceHint = parsed.sourceHint;
  let sawExtract = parsed.explicitFields !== undefined;
  let sawTriage = false;
  let sawFilterStep = false;

  for (const seg of segments) {
    // Check if the entire clause is already consumed by extraction/filter directives.
    const segRangeUnconsumed = mask.slice(seg.start, seg.end).some((v) => !v);
    if (!segRangeUnconsumed) continue;

    // 1. Search clause (e.g. `search for 'browser automation agent'`).
    if (SEARCH_CLAUSE_RE.test(seg.text)) {
      const searchParsed = stripSearchPrefixInClause(seg);
      if (searchParsed !== undefined) {
        const bindings: Record<string, JsonValue> = { targetQuery: searchParsed.query };
        const site = searchParsed.siteHint ?? parsed.siteHint;
        if (site !== undefined) bindings.siteHint = site;
        steps.push({
          id: "english.search_catalog",
          kind: "achieve_facts",
          facts: [clause(atom("search_results_shown", lit(true)))],
          inputBindings: bindings
        });
        intents.push("search_catalog");
        trace.push(`stage:search_catalog("${searchParsed.query}")`);
        markRangeConsumed(mask, seg.start, seg.end);
        continue;
      }
      // If `targetQuery` was already extracted by `constraint-parser.ts` (e.g. `search for X and ...`), emit step!
      if (typeof parsed.inputBindings.targetQuery === "string" && parsed.inputBindings.targetQuery.length > 0) {
        if (!intents.includes("search_catalog")) {
          const bindings: Record<string, JsonValue> = { targetQuery: parsed.inputBindings.targetQuery };
          if (parsed.siteHint !== undefined) bindings.siteHint = parsed.siteHint;
          steps.push({
            id: "english.search_catalog",
            kind: "achieve_facts",
            facts: [clause(atom("search_results_shown", lit(true)))],
            inputBindings: bindings
          });
          intents.push("search_catalog");
          trace.push(`stage:search_catalog("${parsed.inputBindings.targetQuery}")`);
        }
      }
      continue;
    }

    // 2. Navigation clause (`open 'Show' (Show HN) section`, `go to eldorado.gg OSRS accounts section`, `open the article`).
    if (NAV_CLAUSE_RE.test(seg.text)) {
      const navDetails = extractSectionTargetDetails(seg.text);
      if (navDetails !== undefined) {
        const bindings: Record<string, JsonValue> = { targetSection: navDetails.section };
        if (navDetails.siteHint ?? parsed.siteHint) {
          bindings.siteHint = (navDetails.siteHint ?? parsed.siteHint)!;
        }
        if (navDetails.sectionLabel !== undefined) {
          bindings.sectionLabel = navDetails.sectionLabel;
        }
        steps.push({
          id: "english.navigate_section",
          kind: "achieve_facts",
          facts: [clause(atom("view_state", lit(navDetails.section)))],
          inputBindings: bindings
        });
        intents.push("navigate_section");
        trace.push(`stage:navigate_section(${navDetails.section})`);
        markRangeConsumed(mask, seg.start + navDetails.matchStart, seg.start + navDetails.matchEnd);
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

    // 5. Mark `filter to`/`filter by` prefix only when a filter predicate/constraint was actually parsed.
    if (parsed.filterExpr !== undefined || parsed.constraints.length > 0) {
      for (const m of seg.text.matchAll(FILTER_PREFIX_RE)) {
        if (m.index === undefined) continue;
        sawFilterStep = true;
        markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
      }
    }

    // 6. Triage follow-up clause (`and flag urgent incidents`).
    for (const m of seg.text.matchAll(TRIAGE_CLAUSE_RE)) {
      if (m.index === undefined) continue;
      sawTriage = true;
      markRangeConsumed(mask, seg.start + m.index, seg.start + m.index + m[0].length);
    }
  }

  // Also ensure `targetQuery` extracted globally (when its clause got split awkwardly) produces a search step.
  if (
    typeof parsed.inputBindings.targetQuery === "string" &&
    parsed.inputBindings.targetQuery.length > 0 &&
    !intents.includes("search_catalog")
  ) {
    const bindings: Record<string, JsonValue> = { targetQuery: parsed.inputBindings.targetQuery };
    if (parsed.siteHint !== undefined) bindings.siteHint = parsed.siteHint;
    steps.unshift({
      id: "english.search_catalog",
      kind: "achieve_facts",
      facts: [clause(atom("search_results_shown", lit(true)))],
      inputBindings: bindings
    });
    intents.unshift("search_catalog");
    trace.push(`stage:search_catalog("${parsed.inputBindings.targetQuery}")`);
  }

  // Check if any extract verb/noun appeared inside primaryText where already partially consumed.
  if (!sawExtract && P.extractVerb.test(primaryText) && P.recordNoun.test(primaryText)) {
    sawExtract = true;
  }
  if (!sawExtract) return undefined;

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
  const mergedPolicy = {
    ...(parsed.extractionPolicy ?? {}),
    ...(sourceHint !== undefined ? { sourceHint } : {})
  };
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
    hasPolicy ||
    parsed.select !== undefined;

  const sequenceTailBindings: Record<string, JsonValue> = {};
  for (const [key, val] of Object.entries(parsed.inputBindings)) {
    if (steps.length > 1 && (key === "targetQuery" || key === "targetSection" || key === "sectionLabel")) {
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
