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
import { ENGLISH_GOAL_PATTERNS as P, extractSectionTargetDetails } from "./intent-patterns.ts";
import { consumeOpenRecordPhrases, consumeSafeParentheticals, stripExpandedSearchClause } from "./syntax-coverage.ts";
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

const NAV_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to|locate|find)\b/iu;

const SEARCH_CLAUSE_RE =
  /^\s*(?:please\s+)?(?:run\s+a\s+(?:quick\s+)?search\s+for|search(?:\s+or\s+filter)?(?:\s+(?:the\s+)?(?:[a-zA-Z0-9.-]+\s+){1,4}for|\s+for)?|look\s*up|lookup|query|use\s+(?:the\s+)?[^,;]{1,42}?\s+search\s+(?:box|bar|field|input)\s+to\s+(?:look\s*up|search))/iu;

const FOR_EACH_OPEN_TOP_RE =
  /\bopen\s+(?:the\s+)?(?:top|first)\s+(\d+)\s+([a-zA-Z0-9][a-zA-Z0-9_'\s/#-]{1,56}?)(?:\s+(?:starting\s+from\s+(?:'[^']+'|"[^"]+")|listed\s+under\s+[A-Za-z0-9\s'-]{1,28}|in\s+page\s+order))*\s*(?:,\s*(?:to\s+|(?:and(?:\s+then)?|then)\s+)?|\s+(?:to\s+|(?:and(?:\s+then)?|then)\s+))(?:read|inspect|check|extract|get|fetch|grab|collect|capture|retrieve|pull|return|give|list|scrape)\s+(.+?)(?=\s*(?:,\s*(?:and\s+)?return(?:ing)?\b|;\s*return\b|[.!?]|$))/iu;

const FOR_EACH_PREFIX_RE =
  /\bfor\s+each\s+(?:of\s+the\s+)?(?:(?:top|first)\s+(\d+)\s+)?([a-zA-Z][a-zA-Z0-9_\s-]{1,30}?)\s*(?:,\s*|\s+)(?:open\s+(?:it|each|them|the\s+[a-z0-9_-]+|its\s+[a-z0-9_-]+)\s+(?:and(?:\s+then)?|then)\s+)?(?:extract|read|collect|get|grab|return|give|list|scrape|capture|retrieve|pull|fetch)\s+(.+)$/iu;

const FOR_EACH_COLLECT_OPEN_RETURN_RE =
  /\b(?:extract|list|collect|get|fetch|find|gather|pull|take|pick)\s+(?:the\s+)?(?:top|first)\s+(\d+)\s+([a-zA-Z][a-zA-Z0-9_'\s-]{1,42}?)(?:\s+(?:whose|where|that|listed\s+under|with|priced|costing|rated|under|below|over|above|at\s+least|at\s+most)\s+[^,]{1,84})?\s*(?:,\s*|\s+)(?:and\s+then\s+|then\s+|and\s+)?open\s+each\s+(?:linked|listed|matching|dedicated|individual\s+)?(?:[a-zA-Z0-9.'’_-]+\s+){0,4}(?:page|entry|item|record|card|detail|article|link|profile|one)?\s*(?:page\s+)?to\s+(?:read|inspect|check|extract|get|fetch|grab|collect|capture|retrieve|pull)\s+(.+?)(?=\s*(?:,\s*(?:and\s+)?return(?:ing)?\b|;\s*return\b|[.!?]|$))/iu;

const FOR_EACH_EXTRACT_THEN_OPEN_RE =
  /\b(?:extract|list|collect|get|fetch|find|take|pick)\s+(?:the\s+)?(?:top|first)\s+(\d+)\s+([a-zA-Z][a-zA-Z0-9_\s-]{1,36}?)\s*(?:,\s*|\s+)(?:and\s+)?then\s+open\s+(?:each|every|them|those|each\s+one)\s+(?:and(?:\s+then)?|then)\s+(?:extract|read|inspect|check|collect|get|grab|return|give|list|scrape|capture|retrieve|pull|fetch)\s+(.+)$/iu;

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

const DETAIL_FORBIDDEN_WORDS = new Set([
  "email", "send", "notify", "delete", "remove", "publish", "deploy", "submit",
  "buy", "purchase", "compare", "compute", "calculate", "average", "sum",
  "exceed", "survived"
]);

function hasForbiddenDetailAction(rawTail: string): boolean {
  const scrubbed = rawTail
    .replace(/\([^)]*\)/gu, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((w) => w.length > 0);
  if (scrubbed.some((w) => DETAIL_FORBIDDEN_WORDS.has(w))) return true;
  if (/\b(?:without|excluding|never)\b/iu.test(rawTail.replace(/\([^)]*\)/gu, " "))) return true;
  return false;
}

const DEFAULT_FOR_EACH_SOURCE_FIELDS: readonly string[] = ["title"];

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function normalizeIdentifier(raw: string): string {
  const trimmed = raw.trim().replace(/['’]s$/u, "");
  if (/^[a-z][a-zA-Z0-9_]*$/u.test(trimmed) && /[A-Z]/u.test(trimmed)) {
    return trimmed;
  }
  return trimmed
    .toLowerCase()
    .replace(/[^\w\s-]/gu, " ")
    .replace(/[\s-]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

function parseItemExtractFields(rawTail: string): {
  readonly fields: readonly string[];
  readonly optionalFields: readonly string[];
  readonly endLength: number;
} | undefined {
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
    const isOptional = /\(\s*(?:optional|if\s+present|if\s+available|if\s+shown)\s*\)|\b(?:if|when)\s+(?:shown|present|available|listed)\b/iu.test(cleanedPart);
    const withoutNotes = cleanedPart
      .replace(/\b(?:if|when)\s+(?:shown|present|available|listed)\b/iu, " ")
      .replace(/\([^)]*\)/gu, " ")
      .replace(/\s+/gu, " ")
      .trim();
    if (withoutNotes.length === 0 || /[<>!=@]/u.test(withoutNotes)) return undefined;
    const words = withoutNotes.toLowerCase().split(/\s+/u);
    if (words.some((w) => FIELD_INVALID_WORDS.has(w))) return undefined;
    const norm = normalizeIdentifier(withoutNotes);
    if (!/^[a-z][a-zA-Z0-9_]*$/u.test(norm)) return undefined;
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
): { readonly siteHint?: string; readonly query: string; readonly searchScope?: string } | undefined {
  const expanded = stripExpandedSearchClause(segment.text);
  if (expanded === undefined) return undefined;
  return {
    query: expanded.query,
    ...(expanded.searchScope !== undefined ? { searchScope: expanded.searchScope } : {})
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
    if (SEARCH_CLAUSE_RE.test(seg.text)) {
      const parsedSearch = stripSearchPrefixInClause(seg);
      if (parsedSearch !== undefined) {
        const bindings: Record<string, JsonValue> = {
          searchQuery: parsedSearch.query,
          targetQuery: parsedSearch.query
        };
        const site = parsedSearch.siteHint ?? globalSiteHint;
        if (site !== undefined) bindings.siteHint = site;
        if (parsedSearch.searchScope !== undefined) bindings.searchScope = parsedSearch.searchScope;
        steps.push({
          id: "english.search_catalog",
          kind: "achieve_facts",
          facts: [clause(atom("view_state", lit("search_results")))],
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
        const bindings: Record<string, JsonValue> = {
          navCategory: navDetails.label,
          targetQuery: navDetails.label,
          targetSection: navDetails.section
        };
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
        trace.push(`stage:navigate_section(${navDetails.section},"${navDetails.label}")`);
        markRangeConsumed(mask, seg.start, seg.end);
      }
    }
  }
  return steps;
}

/**
 * Compiles drill-down (`for_each`) instructions such as `"collect the first 5 <items>,
 * open each linked <item> page to read its opening summary, and return a table with columns ..."`.
 */
export function tryCompileForEachGoal(
  primaryText: string,
  parsed: ParsedGoalConstraints,
  goalHash: string | undefined
): MultiClauseCompilationOutcome | undefined {
  let match: RegExpExecArray | null = null;
  let patternKind: "open_top" | "for_each" | "extract_then_open" | "collect_open_return" | undefined;
  for (const [kind, re] of [
    ["open_top", FOR_EACH_OPEN_TOP_RE],
    ["for_each", FOR_EACH_PREFIX_RE],
    ["extract_then_open", FOR_EACH_EXTRACT_THEN_OPEN_RE],
    ["collect_open_return", FOR_EACH_COLLECT_OPEN_RETURN_RE]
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
  let itemFields: readonly string[];
  let itemOptionalFields: readonly string[] = [];
  let detailHint: string | undefined;
  let consumedEnd: number;

  if (patternKind === "collect_open_return" || (patternKind === "open_top" && parsed.explicitFields !== undefined)) {
    if (tailRaw.trim().length === 0 || hasForbiddenDetailAction(tailRaw)) {
      return {
        matched: false,
        reason: "Drill-down detail phrase contains unsupported actions or predicates.",
        unresolvedPhrases: [tailRaw.trim()]
      };
    }
    detailHint = tailRaw.trim();
    if (parsed.explicitFields !== undefined && parsed.explicitFields.length > 0) {
      itemFields = [...parsed.explicitFields];
      itemOptionalFields = [...(parsed.optionalFields ?? [])];
    } else {
      const parsedDetail = parseItemExtractFields(tailRaw);
      if (parsedDetail === undefined) {
        return {
          matched: false,
          reason: "Drill-down instruction does not enumerate clear fields to extract per item.",
          unresolvedPhrases: [tailRaw.trim()]
        };
      }
      itemFields = parsedDetail.fields;
      itemOptionalFields = parsedDetail.optionalFields;
    }
    consumedEnd = match.index + match[0].length;
  } else {
    const parsedItemFields = parseItemExtractFields(tailRaw);
    if (parsedItemFields === undefined) {
      return {
        matched: false,
        reason: "Drill-down instruction does not enumerate clear fields to extract per item.",
        unresolvedPhrases: [tailRaw.trim()]
      };
    }
    itemFields = parsedItemFields.fields;
    itemOptionalFields = parsedItemFields.optionalFields;
    const tailOffset = match[0].lastIndexOf(tailRaw);
    consumedEnd =
      tailOffset >= 0
        ? match.index + tailOffset + parsedItemFields.endLength
        : match.index + match[0].length;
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

  markRangeConsumed(mask, match.index, consumedEnd);

  if ((patternKind === "collect_open_return" || patternKind === "open_top") && parsed.explicitFields !== undefined) {
    const trailingAfter = primaryText.slice(consumedEnd);
    const trailingReturn =
      /^\s*(?:,\s*)?(?:and\s+)?(?:return|returning|give|provide|output|report)\s+(?:a\s+|the\s+)?(?:table|list|grid)?/iu.exec(
        trailingAfter
      );
    if (trailingReturn !== null) {
      markRangeConsumed(mask, consumedEnd, consumedEnd + trailingReturn[0].length);
    }
    if (detailHint !== undefined) {
      trace.push(`for_each:detail="${detailHint}"`);
    }
  }

  // Fallback search step if `constraint-parser.ts` already claimed `targetQuery` before `match.index`.
  if (
    typeof parsed.inputBindings.targetQuery === "string" &&
    parsed.inputBindings.targetQuery.length > 0 &&
    !intents.includes("search_catalog")
  ) {
    const searchBindings: Record<string, JsonValue> = {
      searchQuery: parsed.inputBindings.targetQuery,
      targetQuery: parsed.inputBindings.targetQuery
    };
    if (parsed.siteHint !== undefined) searchBindings.siteHint = parsed.siteHint;
    if (typeof parsed.inputBindings.searchScope === "string") {
      searchBindings.searchScope = parsed.inputBindings.searchScope;
    }
    leadingSteps.unshift({
      id: "english.search_catalog",
      kind: "achieve_facts",
      facts: [clause(atom("view_state", lit("search_results")))],
      inputBindings: searchBindings
    });
    intents.unshift("search_catalog");
    trace.push(`stage:search_catalog("${parsed.inputBindings.targetQuery}")`);
  }

  if (match.index > 0) {
    const prefixSegs = splitGoalClauses(primaryText.slice(0, match.index), 0);
    consumeOpenRecordPhrases(primaryText, prefixSegs, mask, { allowMainFind: true });
    consumeSafeParentheticals(primaryText, mask);
  }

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
    fields: [...itemFields],
    ...(itemOptionalFields.length > 0
      ? { extraction: { optionalFields: [...itemOptionalFields] } }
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
  trace.push(`frame:for_each(${sourceHint ?? "items"},limit=${String(limit ?? "all")},fields=${itemFields.join(",")})`);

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
