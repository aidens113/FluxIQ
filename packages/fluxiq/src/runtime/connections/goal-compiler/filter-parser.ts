import type {
  FactTerm,
  GoalConstraint,
  GoalConstraintOperator,
  GoalFilterExpr,
  GoalFilterPredicate
} from "@fluxiq/contracts/connections";
import { extractDurations, parseFormattedNumber } from "../grounding/index.ts";
import type { TextRange } from "./clause-splitter.ts";
import { alignPredicateField, parseExtendedPredicates } from "./predicate-grammar.ts";

export type ParsedFilterResult = {
  readonly predicates: readonly GoalFilterPredicate[];
  readonly conjunctiveConstraints: readonly GoalConstraint[];
  readonly filterExpr?: GoalFilterExpr;
  readonly consumedRanges: readonly TextRange[];
  readonly consumedSpans: readonly string[];
  readonly contradictions: readonly string[];
  readonly trace: readonly string[];
};

const FORMATTED_NUM_SRC = "((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|\\.\\d+)([kKmMbBtT])?";

const DURATION_UNITS = new Set([
  "second", "seconds", "sec", "secs", "minute", "minutes", "min", "mins",
  "hour", "hours", "hr", "hrs", "day", "days", "week", "weeks", "wk", "wks"
]);

const RESERVED_NON_METRIC_UNITS = new Set([
  "page", "pages", "batch", "batches", "slice", "slices", "time", "times",
  "item", "items", "unit", "units", "copy", "copies", "pack", "packs",
  "piece", "pieces", "pc", "pcs", "star", "stars", "percent", "pct",
  "usd", "eur", "gbp", "cad", "aud", "jpy", "chf", "nzd", "inr",
  "dollar", "dollars", "euro", "euros", "pound", "pounds",
  "and", "or", "with", "that", "which", "from", "to", "in", "on", "at",
  "by", "for", "of", "as", "is", "are", "the", "a", "an", "results",
  "records", "rows", "listings", "cards", "tiles", "blocks", "entries",
  "repos", "repositories", "packages", "crates", "questions", "books",
  "methods", "quests", "accounts", "posts", "stories", "papers", "missions",
  "articles", "cheapest", "highest", "lowest", "newest", "oldest", "top", "first",
  "if", "when", "where", "then", "also", "keep", "keeping", "worth", "only"
]);

const METRIC_FIELD_STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "it", "that", "this", "which", "who", "whose",
  "where", "with", "having", "has", "have", "worth", "scoring", "earning", "if",
  "only", "keep", "keeping", "return", "give", "provide", "extract", "list",
  "collect", "from", "page", "pages", "batch", "batches", "slice", "slices",
  "top", "first", "price", "cost", "budget", "priced", "rating", "rated",
  "item", "items", "product", "products", "story", "stories", "post", "posts",
  "quest", "quests", "record", "records", "entry", "entries", "row", "rows",
  "result", "results", "card", "cards", "listing", "listings", "repo", "repos",
  "package", "packages", "crate", "crates", "question", "questions", "book",
  "books", "paper", "papers", "mission", "missions", "method", "methods",
  "account", "accounts", "every", "each", "all"
]);

const METRIC_FIELD_DISALLOWED_NEXT_SRC =
  "is|are|of|at|more|less|fewer|greater|under|below|over|above|no|strictly|equals?|equal|min(?:imum)?|max(?:imum)?|with|having|has|have|worth|where|whose|that|which|who|and|or|if|only|keep(?:ing)?|every|each|all|return|extract|collect|list|story|stories|post|posts|quest|quests|item|items|record|records|entry|entries|row|rows|result|results|card|cards|listing|listings|paper|papers|mission|missions";

const CASE_MODE_SUFFIX_SRC = "(?:\\s*\\(\\s*case[- ]?(in)?sensitive\\s*\\))?";

const COMPARATOR_SRC =
  "(>=|<=|!=|>|<|=|at\\s+least|at\\s+most|no\\s+less\\s+than|no\\s+more\\s+than|more\\s+than|greater\\s+than|strictly\\s+over|strictly\\s+under|over|above|less\\s+than|fewer\\s+than|under|below|equals?|equal\\s+to|min(?:imum)?(?:\\s+of)?|max(?:imum)?(?:\\s+of)?)";

// Multi-field & multi-value text predicate (supports 3+ quoted terms separated by commas):
// "whose title or abstract mentions 'web', 'agent', or 'browser' (case-insensitive)"
const TERM_VALUE_LIST_SRC =
  "(?:(?:the\\s+(?:word|term|phrase|text|substring|letter|prefix)s?\\s+)?(?:'[^']*'|\"[^\"]*\"|[^,;.!?()])+(?:\\s*,\\s*(?:(?:or|and)\\s+)?(?:'[^']*'|\"[^\"]*\"|[A-Za-z0-9_-]+))*)";

const MULTI_TEXT_MATCH_RE = new RegExp(
  `\\b(?:whose|where)\\s+([a-zA-Z][a-zA-Z0-9_ ]{0,48}?)\\s+(does\\s+not|doesn't|do\\s+not|don't)?\\s*(?:mentions?|contains?|includes?|matches?|has|have)\\s+(${TERM_VALUE_LIST_SRC})${CASE_MODE_SUFFIX_SRC}(?=\\s*(?:[,;.!?()]|\\bwith\\s+(?:columns?|fields?|at\\s+least|at\\s+most|over|under|more|less)\\b|\\bfrom\\s+(?:the\\s+)?(?:first|next|those)\\b|\\bsort(?:ed)?\\b|\\bdedup|\\bexclud(?:e|ing)\\b|\\bin\\s+(?:page|table|rank|result|chronological)\\s+order\\b|\\bas\\s+a\\b|\\band\\s+(?:return|give|provide|extract|list|collect|sort|filter|open|at\\s+least|at\\s+most|more\\s+than|over|under)\\b|$))`,
  "giu"
);

const STANDALONE_MENTION_RE = new RegExp(
  `\\b(?:not\\s+)?(?:mentioning|mentions?|containing|contains?|including|includes?|matching|matches?)\\s+(${TERM_VALUE_LIST_SRC})${CASE_MODE_SUFFIX_SRC}(?=\\s*(?:[,;.!?()]|\\bwith\\s+(?:columns?|fields?)\\b|\\bfrom\\s+(?:the\\s+)?(?:first|next|those)\\b|\\bsort(?:ed)?\\b|\\bdedup|\\bexclud(?:e|ing)\\b|\\bin\\s+(?:page|table|rank|result|chronological)\\s+order\\b|\\bas\\s+a\\b|\\band\\s+(?:return|give|provide|extract|list|collect|sort|filter|open)\\b|$))`,
  "giu"
);

const EQ_VALUE_SKIP_WORDS = new Set([
  "at", "more", "less", "fewer", "greater", "over", "above", "under", "below",
  "no", "strictly", "between", "positive", "negative", "not", "equal", "equals",
  "roughly", "about", "around", "approximately", "minimum", "maximum", "min", "max"
]);

// Equality text filter: "where language is TypeScript", "where status is open"
const FIELD_EQ_TEXT_RE =
  /\b(?:whose|where)\s+([a-zA-Z][a-zA-Z0-9_ ]{0,28}?)\s+(?:(is\s+not|isn't|are\s+not|aren't|!=)|(is|are|equals?|equal\s+to|=))\s+(?:"([^"]+)"|'([^']+)'|([a-zA-Z][a-zA-Z0-9_.-]*))\b/giu;

const TAGGED_OR_LANGUAGE_RE =
  /\b(?:tagged(?:\s+with)?|with\s+tag|in\s+language|written\s+in)\s+(.+?)(?=\s*(?:,|;|\.|!|\?|\)|\bwith\b|\bfrom\b|\bsort|\bdedup|\bexclud|\band\s+(?:return|give|extract|list|sort)\b|$))/giu;

// Row exclusion predicate: "excluding archived", "(excluding Earth-orbit and lunar-orbit-only missions)"
const ROW_EXCLUSION_RE =
  /\(?\s*\b(?:excluding|exclude|not\s+including|omitting|omit|skipping|except\s+for)\s+(.+?)(?=\s*(?:[,;.!?)]|\bwith\s+(?:columns?|fields?)\b|\bfrom\s+(?:the\s+)?(?:first|next|those)\b|\bsort(?:ed)?\b|\bdedup|\bin\s+(?:chronological|alphabetical|page|result|reverse)\s+order\b|\band\s+(?:return|give|provide|extract|list|collect|sort|filter|open)\b|$))\s*\)?/giu;

// Semantic relative-clause row predicate: "that landed on the Moon", "that arrived in Denver"
const SEMANTIC_RELATIVE_PRED_RE =
  /\bthat\s+([a-z][a-z]+(?:ed|en|s|es|ing)?)\s+(on|in|at|to|from|into|onto|for|with|under|over|through|across|by|near|within)\s+((?:the\s+|a\s+|an\s+)?[A-Za-z0-9][A-Za-z0-9_-]*(?:\s+[A-Za-z0-9][A-Za-z0-9_-]*){0,2})(?=\s*(?:[,;.!?()]|\band\b|\bor\b|\bbut\b|\bwith\b|\bfrom\b|\bsort|\bdedup|\bexclud|\bas\s+a\b|\bin\s+(?:chronological|alphabetical|page|result|reverse)\s+order\b|$))/giu;

const EXCLUDED_HEAD_NOUNS = new Set([
  "item", "items", "record", "records", "row", "rows", "entry", "entries",
  "listing", "listings", "result", "results", "post", "posts", "story", "stories",
  "paper", "papers", "mission", "missions", "repo", "repos", "repository",
  "repositories", "package", "packages", "crate", "crates", "question", "questions",
  "book", "books", "quest", "quests", "card", "cards", "account", "accounts",
  "ticket", "tickets", "shipment", "shipments", "release", "releases"
]);

const VAGUE_OR_DISALLOWED_PREDICATE_WORDS = new Set([
  "yesterday", "today", "tomorrow", "winter", "summer", "spring", "fall", "autumn",
  "morning", "evening", "night", "week", "weeks", "month", "months", "year", "years",
  "quarter", "quarters", "season", "seasons", "ago", "last", "next", "recently",
  "baseline", "threshold", "criterion", "criteria", "quota", "expectation",
  "average", "median", "mean", "sum", "total", "audit", "proprietary", "unknown"
]);

const DISALLOWED_RELATIVE_VERBS = new Set([
  "has", "have", "had", "is", "are", "was", "were", "be", "been", "being",
  "appears", "seems", "exceeds", "exceed", "survived", "contains", "contain",
  "mentions", "mention", "includes", "include", "matches", "match"
]);

// Prefix numeric comparison: "where mining lvl is > 30", "with score at least 5"
const PREFIX_METRIC_CMP_RE = new RegExp(
  `\\b(?:(?:where|whose|with|having|has|have|worth|keeping|keep|if|and|or)\\s+)?((?!(?:${METRIC_FIELD_DISALLOWED_NEXT_SRC})\\b)[a-zA-Z][a-zA-Z0-9_]*(?:\\s+(?!(?:${METRIC_FIELD_DISALLOWED_NEXT_SRC})\\b)[a-zA-Z][a-zA-Z0-9_]*){0,2})\\s+(?:is\\s+|are\\s+|of\\s+)?${COMPARATOR_SRC}\\s+${FORMATTED_NUM_SRC}(?:\\s+([a-zA-Z]+))?(?![a-zA-Z0-9_-]|\\s*\\/\\s*(?:5|10|100))`,
  "giu"
);

// Suffix numeric metric comparison: "at least 20 points", "worth at least 1 quest point"
const TWO_WORD_METRIC_TAILS = new Set([
  "point", "points", "score", "scores", "hour", "hours", "day", "days", "vote", "votes",
  "view", "views", "star", "stars", "comment", "comments", "answer", "answers",
  "download", "downloads", "edition", "editions", "level", "levels", "lvl", "count",
  "counts", "rank", "ranks", "rating", "ratings", "credit", "credits", "unit", "units"
]);

const SUFFIX_METRIC_CMP_RE = new RegExp(
  `(?<![$€£¥]\\s*)(?:\\b(?:worth|has|have|having|scoring|earning)\\s+)?\\b${COMPARATOR_SRC}\\s+${FORMATTED_NUM_SRC}\\s+([a-zA-Z][a-zA-Z0-9_-]{1,24})(?:\\s+([a-zA-Z][a-zA-Z0-9_-]{1,24}))?(?![a-zA-Z0-9_-])`,
  "giu"
);

// "20 or more points", "5+ comments", "10 or fewer replies"
const NUM_PLUS_METRIC_RE = new RegExp(
  `(?<![$€£¥\\w])(${FORMATTED_NUM_SRC})(?:\\s*\\+|\\s+or\\s+(more|higher|above|greater|fewer|less|lower|under|below))\\s+([a-zA-Z][a-zA-Z0-9_-]{1,24})(?![a-zA-Z0-9_-])`,
  "giu"
);

// High-count stars (GitHub repos etc.): "at least 1000 stars", "at least 500 total stars", "> 10k stars"
const HIGH_STAR_COUNT_RE = new RegExp(
  `\\b${COMPARATOR_SRC}\\s+${FORMATTED_NUM_SRC}\\s+(?:(?:total|unique|active|net)\\s+)?stars?\\b`,
  "giu"
);

const SAFETY_VERB_WORDS = new Set([
  "place", "placing", "confirm", "confirming", "complete", "completing",
  "buy", "buying", "purchase", "purchasing", "order", "ordering",
  "delete", "deleting", "remove", "removing", "publish", "publishing",
  "submit", "submitting", "send", "sending", "pay", "paying", "checkout"
]);

const UNQUOTED_TERM_INVALID_WORDS = new Set([
  ...SAFETY_VERB_WORDS,
  "that", "which", "who", "whose", "where", "when", "while", "because",
  "is", "are", "was", "were", "be", "been", "have", "has", "had",
  "will", "would", "should", "could", "can", "may", "might", "must",
  "from", "into", "with", "without", "before", "after", "if", "then",
  "please", "return", "extract", "collect", "list", "open", "search",
  "give", "provide", "find", "sort", "filter", "compare", "compute",
  "calculate", "email", "notify"
]);

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a[0] < b[1] && b[0] < a[1];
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

function mapComparator(raw: string): GoalConstraintOperator {
  const norm = raw.toLowerCase().replace(/\s+/gu, " ").trim();
  if (norm === ">=" || norm === "at least" || norm === "no less than" || norm.startsWith("min")) {
    return "gte";
  }
  if (norm === ">" || norm === "more than" || norm === "greater than" || norm === "over" || norm === "above" || norm === "strictly over") {
    return "gt";
  }
  if (norm === "<=" || norm === "at most" || norm === "no more than" || norm.startsWith("max")) {
    return "lte";
  }
  if (norm === "<" || norm === "less than" || norm === "fewer than" || norm === "under" || norm === "below" || norm === "strictly under") {
    return "lt";
  }
  if (norm === "!=") return "neq";
  return "eq";
}

function parseTermList(raw: string): { readonly op: "and" | "or"; readonly values: readonly string[] } | undefined {
  const trimmed = raw
    .trim()
    .replace(/^(?:the\s+(?:word|term|phrase|text|substring|letter|prefix)s?\s+)/iu, "")
    .replace(/[.!?]+$/u, "")
    .trim();
  if (trimmed.length === 0) return undefined;

  // Reject bare safety verbs or unparsed prose clauses.
  const quotedItems: Array<{ readonly value: string; readonly start: number; readonly end: number }> = [];
  for (const match of trimmed.matchAll(/'([^']+)'|"([^"]+)"/gu)) {
    const start = match.index;
    const val = (match[1] ?? match[2] ?? "").trim();
    if (start !== undefined && val.length > 0) {
      quotedItems.push({ value: val, start, end: start + match[0].length });
    }
  }

  if (quotedItems.length > 0) {
    // Ensure nothing meaningful exists outside quotes besides `or` / `and` / `,`.
    let remainder = trimmed;
    for (const q of [...quotedItems].reverse()) {
      remainder = `${remainder.slice(0, q.start)} ${remainder.slice(q.end)}`;
    }
    const cleanRem = remainder.replace(/[,]/gu, " ").trim().toLowerCase();
    if (cleanRem.length > 0 && !/^(?:(?:or|and)\s*)+$/u.test(cleanRem)) {
      return undefined;
    }
    const op: "and" | "or" = /\band\b/iu.test(cleanRem) && !/\bor\b/iu.test(cleanRem) ? "and" : "or";
    return { op, values: quotedItems.map((q) => q.value) };
  }

  const hasOr = /\bor\b/iu.test(trimmed);
  const hasAnd = /\band\b/iu.test(trimmed);
  const op: "and" | "or" = hasAnd && !hasOr ? "and" : "or";
  const parts = trimmed
    .split(/\s*(?:,\s*(?:or|and)\s+|,|\s+or\s+|\s+and\s+)\s*/iu)
    .map((entry) => entry.replace(/^["']|["']$/gu, "").trim())
    .filter((entry) => entry.length > 0);
  if (parts.length === 0) return undefined;
  for (const part of parts) {
    const words = part.toLowerCase().split(/\s+/u);
    if (words.some((w) => UNQUOTED_TERM_INVALID_WORDS.has(w))) return undefined;
  }
  return { op, values: parts };
}

function parseFieldList(raw: string): readonly string[] | undefined {
  const parts = raw
    .split(/\s*(?:\s+or\s+|\s+and\s+|,)\s*/iu)
    .map(normalizeIdentifier)
    .filter((entry) => /^[a-z][a-z0-9_]*$/u.test(entry));
  if (parts.length === 0) return undefined;
  if (parts.some((p) => METRIC_FIELD_STOP_WORDS.has(p))) return undefined;
  return [...new Set(parts)];
}

function canonicalSingularKey(name: string): string {
  const flat = name.toLowerCase().replace(/[_\s-]+/gu, "");
  return flat.endsWith("s") && flat.length > 2 ? flat.slice(0, -1) : flat;
}

function alignFieldWithKnownColumns(rawField: string, knownFields?: readonly string[]): string {
  return alignPredicateField(rawField, knownFields);
}

function stripTrailingHeadRecordNoun(rawTerm: string): string {
  const parts = rawTerm.trim().split(/\s+/u);
  const head = parts.slice(0, -1);
  const last = parts[parts.length - 1];
  if (head.length > 0 && last !== undefined && EXCLUDED_HEAD_NOUNS.has(last.toLowerCase())) {
    return head.join(" ").trim();
  }
  return rawTerm.trim();
}

function isStarCountMetric(value: number, hasSuffix: boolean, rawNumber: string): boolean {
  return hasSuffix || rawNumber.includes(",") || value > 5;
}

function predicateToConstraint(predicate: GoalFilterPredicate): GoalConstraint {
  return {
    field: predicate.field,
    operator: predicate.operator,
    value: predicate.value,
    ...(predicate.targetFields !== undefined ? { targetFields: predicate.targetFields } : {}),
    ...(predicate.unit !== undefined ? { unit: predicate.unit } : {}),
    ...(predicate.valueKind !== undefined ? { valueKind: predicate.valueKind } : {})
  };
}

function checkGenericNumericContradictions(
  predicates: readonly GoalFilterPredicate[],
  contradictions: string[]
): void {
  const byField = new Map<string, GoalFilterPredicate[]>();
  for (const pred of predicates) {
    if (pred.value.kind !== "literal" || typeof pred.value.value !== "number") continue;
    const list = byField.get(pred.field) ?? [];
    list.push(pred);
    byField.set(pred.field, list);
  }
  for (const [field, entries] of byField.entries()) {
    let lower: { readonly value: number; readonly inclusive: boolean } | undefined;
    let upper: { readonly value: number; readonly inclusive: boolean } | undefined;
    let exact: number | undefined;

    for (const entry of entries) {
      const val = (entry.value as { kind: "literal"; value: number }).value;
      if (entry.operator === "eq") {
        if (exact !== undefined && exact !== val) {
          contradictions.push(`Conflicting exact ${field} values: ${String(exact)} and ${String(val)}.`);
        }
        exact = val;
      } else if (entry.operator === "gte") {
        if (lower === undefined || val > lower.value || (val === lower.value && lower.inclusive)) {
          lower = { value: val, inclusive: true };
        }
      } else if (entry.operator === "gt") {
        if (lower === undefined || val > lower.value || (val === lower.value && lower.inclusive)) {
          lower = { value: val, inclusive: false };
        }
      } else if (entry.operator === "lte") {
        if (upper === undefined || val < upper.value || (val === upper.value && upper.inclusive)) {
          upper = { value: val, inclusive: true };
        }
      } else if (entry.operator === "lt") {
        if (upper === undefined || val < upper.value || (val === upper.value && upper.inclusive)) {
          upper = { value: val, inclusive: false };
        }
      }
    }

    if (lower !== undefined && upper !== undefined) {
      if (lower.value > upper.value || (lower.value === upper.value && (!lower.inclusive || !upper.inclusive))) {
        contradictions.push(
          `Contradictory ${field} bounds: cannot satisfy ${lower.inclusive ? ">=" : ">"} ${String(lower.value)} and ${upper.inclusive ? "<=" : "<"} ${String(upper.value)}.`
        );
      }
    }
    if (exact !== undefined) {
      if (lower !== undefined && (exact < lower.value || (exact === lower.value && !lower.inclusive))) {
        contradictions.push(`Contradictory ${field} bounds: exact ${String(exact)} violates lower bound ${String(lower.value)}.`);
      }
      if (upper !== undefined && (exact > upper.value || (exact === upper.value && !upper.inclusive))) {
        contradictions.push(`Contradictory ${field} bounds: exact ${String(exact)} violates upper bound ${String(upper.value)}.`);
      }
    }
  }
}

/**
 * Deterministically extracts generic metric, duration, multi-field text (`OR`/`AND`),
 * and row-exclusion (`NOT`) predicates into a lossless `GoalFilterExpr` with exact
 * `[start, end]` span tracking so unhandled predicates fail closed.
 */
export function parseFilterExpressions(
  text: string,
  preClaimedRanges: readonly TextRange[] = [],
  knownFields?: readonly string[]
): ParsedFilterResult {
  const consumedRanges: TextRange[] = [];
  const consumedSpans: string[] = [];
  const contradictions: string[] = [];
  const trace: string[] = [];
  const exprs: GoalFilterExpr[] = [];
  const flatPredicates: GoalFilterPredicate[] = [];
  const conjunctivePredicates: GoalFilterPredicate[] = [];
  const seenKey = new Set<string>();

  const isClaimed = (range: TextRange): boolean =>
    preClaimedRanges.some((r) => rangesOverlap(r, range)) ||
    consumedRanges.some((r) => rangesOverlap(r, range));

  const claim = (start: number, end: number): void => {
    consumedRanges.push([start, end]);
    const raw = text.slice(start, end).trim();
    if (raw.length > 0) consumedSpans.push(raw);
  };

  const addSimplePredicate = (pred: GoalFilterPredicate, label?: string): void => {
    const valStr = pred.value.kind === "literal" ? String(pred.value.value) : pred.value.kind;
    const key = `${pred.field}:${pred.operator}:${valStr}:${pred.targetFields?.join("|") ?? ""}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    flatPredicates.push(pred);
    conjunctivePredicates.push(pred);
    exprs.push(pred);
    trace.push(label ?? `filter:${pred.field} ${pred.operator} ${valStr}`);
  };

  const lowerText = text.toLowerCase();
  const hasDigit = /\d/u.test(text);
  const hasWhereOrWhose = lowerText.includes("where") || lowerText.includes("whose");

  // 1. Multi-field & multi-value text predicates (`whose title or abstract mentions 'web' or 'browser'`).
  if (hasWhereOrWhose) {
  for (const match of text.matchAll(MULTI_TEXT_MATCH_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const fields = parseFieldList(match[1] ?? "");
    const negated = match[2] !== undefined;
    const terms = parseTermList(match[3] ?? "");
    const caseInsensitive = match[4] !== undefined;
    if (fields === undefined || terms === undefined) continue;

    const innerPreds: GoalFilterPredicate[] = terms.values.map((val) => ({
      kind: "predicate",
      field: fields[0]!,
      operator: "contains",
      value: literal(val),
      ...(fields.length > 1 ? { targetFields: [...fields] } : {}),
      valueKind: "text"
    }));
    const combined: GoalFilterExpr =
      innerPreds.length === 1
        ? innerPreds[0]!
        : { kind: terms.op, exprs: innerPreds };
    const finalExpr: GoalFilterExpr = negated ? { kind: "not", expr: combined } : combined;
    exprs.push(finalExpr);
    if (!negated && innerPreds.length === 1) {
      conjunctivePredicates.push(innerPreds[0]!);
    }
    trace.push(
      `filter:${negated ? "not " : ""}[${fields.join("|")}] contains (${terms.values.join(` ${terms.op} `)})${caseInsensitive ? " [ci]" : ""}`
    );
    claim(start, end);
  }
  }

  // 1b. Extended numeric, year, percent, signed polarity, starts-with, status/designation, and semantic predicates
  // MUST run BEFORE generic `FIELD_EQ_TEXT_RE` so "is at least 4.0%" never parses as `eq "at"`.
  parseExtendedPredicates({
    text,
    ...(knownFields !== undefined ? { knownFields } : {}),
    isClaimed,
    claim,
    addPredicate: addSimplePredicate,
    addExpr: (expr, label) => {
      exprs.push(expr);
      if (expr.kind === "predicate") conjunctivePredicates.push(expr);
      trace.push(label);
    }
  });

  // 2. Field equality (`where language is TypeScript`).
  if (hasWhereOrWhose) {
  for (const match of text.matchAll(FIELD_EQ_TEXT_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const field = normalizeIdentifier(match[1] ?? "");
    const rawVal = (match[4] ?? match[5] ?? match[6] ?? "").trim();
    if (!/^[a-z][a-z0-9_]*$/u.test(field) || METRIC_FIELD_STOP_WORDS.has(field) || rawVal.length === 0) {
      continue;
    }
    if (match[4] === undefined && match[5] === undefined && EQ_VALUE_SKIP_WORDS.has(rawVal.toLowerCase())) {
      continue;
    }
    if (field === "price" || field === "rating") continue;
    const negated = match[2] !== undefined;
    const pred: GoalFilterPredicate = {
      kind: "predicate",
      field,
      operator: negated ? "neq" : "eq",
      value: literal(rawVal),
      valueKind: "text"
    };
    addSimplePredicate(pred, `filter:${field} ${pred.operator} "${rawVal}"`);
    claim(start, end);
  }
  }

  // 3. Row-level content exclusions (`excluding archived`, `(excluding A and B)` -> De Morgan: NOT (A OR B)).
  if (/\b(?:exclud|not\s+including|omit|skipping|except\s+for)/iu.test(text)) {
  for (const match of text.matchAll(ROW_EXCLUSION_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const terms = parseTermList(match[1] ?? "");
    if (terms === undefined) continue;
    const cleanedValues = terms.values.map(stripTrailingHeadRecordNoun).filter((v) => v.length > 0);
    if (cleanedValues.length === 0) continue;
    const innerPreds: GoalFilterPredicate[] = cleanedValues.map((val) => ({
      kind: "predicate",
      field: "label",
      operator: "contains",
      value: literal(val),
      valueKind: "text"
    }));
    // In English, "excluding A and B" excludes rows matching A OR B (De Morgan: NOT (A OR B)).
    const innerExpr: GoalFilterExpr =
      innerPreds.length === 1 ? innerPreds[0]! : { kind: "or", exprs: innerPreds };
    exprs.push({ kind: "not", expr: innerExpr });
    trace.push(`filter:not(label contains (${cleanedValues.join(" or ")}))`);
    claim(start, end);
  }
  }

  // 3b. Semantic relative-clause row predicate (`that landed on the Moon`).
  if (/\bthat\b/iu.test(text)) {
  for (const match of text.matchAll(SEMANTIC_RELATIVE_PRED_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const verb = (match[1] ?? "").toLowerCase();
    const prep = (match[2] ?? "").toLowerCase();
    const objRaw = (match[3] ?? "").trim();
    const objWords = objRaw.toLowerCase().split(/\s+/u);
    if (
      verb.length === 0 ||
      objRaw.length === 0 ||
      SAFETY_VERB_WORDS.has(verb) ||
      UNQUOTED_TERM_INVALID_WORDS.has(verb) ||
      DISALLOWED_RELATIVE_VERBS.has(verb) ||
      objWords.some((w) => VAGUE_OR_DISALLOWED_PREDICATE_WORDS.has(w) || UNQUOTED_TERM_INVALID_WORDS.has(w))
    ) {
      continue;
    }
    const phrase = `${verb} ${prep} ${objRaw}`;
    const pred: GoalFilterPredicate = {
      kind: "predicate",
      field: "label",
      operator: "matches_concept",
      value: literal(phrase),
      valueKind: "text"
    };
    addSimplePredicate(pred, `filter:label matches_concept "${phrase}"`);
    claim(start, end);
  }
  }

  // 4. Tagged / language filters (`tagged rust`, `in language TypeScript`).
  if (lowerText.includes("tag") || lowerText.includes("language") || lowerText.includes("written in")) {
  for (const match of text.matchAll(TAGGED_OR_LANGUAGE_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const isLang = /\blanguage\b|\bwritten\s+in\b/iu.test(match[0]);
    const field = isLang ? "language" : "tags";
    const terms = parseTermList(match[1] ?? "");
    if (terms === undefined) continue;
    const innerPreds: GoalFilterPredicate[] = terms.values.map((val) => ({
      kind: "predicate",
      field,
      operator: isLang ? "eq" : "contains",
      value: literal(val),
      valueKind: "text"
    }));
    if (innerPreds.length === 1) {
      addSimplePredicate(innerPreds[0]!);
    } else {
      exprs.push({ kind: terms.op, exprs: innerPreds });
      trace.push(`filter:${field}(${terms.values.join(` ${terms.op} `)})`);
    }
    claim(start, end);
  }
  }

  // 5. Standalone mentions/contains (`mentioning rust`, `containing 'browser' or 'agent'`).
  // Never match adjectival `matching` in "the first 3 matching product pages".
  if (/\b(?:mention|contain|includ|match)/iu.test(text)) {
  for (const match of text.matchAll(STANDALONE_MENTION_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    if (/^matching\b/iu.test(match[0])) {
      const before = text.slice(Math.max(0, start - 24), start);
      if (/\b(?:the|first|top|next|last|all|every|each|only|these|those|any|some|\d+)\s+$/iu.test(before)) continue;
    }
    const negated = /^not\s+/iu.test(match[0]);
    const terms = parseTermList(match[1] ?? "");
    if (terms === undefined) continue;
    const innerPreds: GoalFilterPredicate[] = terms.values.map((val) => ({
      kind: "predicate",
      field: "label",
      operator: "contains",
      value: literal(val),
      valueKind: "text"
    }));
    const innerExpr: GoalFilterExpr =
      innerPreds.length === 1 ? innerPreds[0]! : { kind: terms.op, exprs: innerPreds };
    if (negated) {
      exprs.push({ kind: "not", expr: innerExpr });
    } else if (innerPreds.length === 1) {
      addSimplePredicate(innerPreds[0]!);
    } else {
      exprs.push(innerExpr);
    }
    trace.push(`filter:${negated ? "not " : ""}label contains (${terms.values.join(` ${terms.op} `)})`);
    claim(start, end);
  }
  }

  // 6. High-count stars (e.g. GitHub `at least 1000 stars`, `> 10k stars` -> metric `stars`, NOT 5-star rating!).
  if (hasDigit && lowerText.includes("star")) {
  for (const match of text.matchAll(HIGH_STAR_COUNT_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const compRaw = match[1] ?? "";
    const numRaw = match[2] ?? "";
    const suffix = match[3];
    const value = parseFormattedNumber(numRaw, suffix);
    if (!Number.isFinite(value)) continue;
    if (!isStarCountMetric(value, suffix !== undefined, numRaw)) continue;
    const pred: GoalFilterPredicate = {
      kind: "predicate",
      field: "stars",
      operator: mapComparator(compRaw),
      value: literal(value),
      unit: "stars",
      valueKind: "number"
    };
    addSimplePredicate(pred);
    claim(start, end);
  }
  }

  // 7. Prefix metric predicates (`where mining lvl is > 30`, `with score at least 5`, `points >= 20`).
  if (hasDigit) {
  for (const match of text.matchAll(PREFIX_METRIC_CMP_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const rawUnit = match[5]?.toLowerCase();
    const includeUnit = rawUnit !== undefined && !RESERVED_NON_METRIC_UNITS.has(rawUnit);
    const end = includeUnit
      ? start + match[0].length
      : start + (match[5] !== undefined ? match[0].replace(/\s+[a-zA-Z]+$/u, "").length : match[0].length);
    if (isClaimed([start, end])) continue;
    const rawField = (match[1] ?? "").trim();
    const fieldWords = rawField.toLowerCase().split(/\s+/u);
    if (fieldWords.some((w) => METRIC_FIELD_STOP_WORDS.has(w))) continue;
    const field = alignFieldWithKnownColumns(normalizeIdentifier(rawField), knownFields);
    if (!/^[a-z][a-z0-9_]*$/u.test(field)) continue;
    const compRaw = match[2] ?? "";
    const numRaw = match[3] ?? "";
    const suffix = match[4];
    const unitRaw = includeUnit ? rawUnit : undefined;
    const value = parseFormattedNumber(numRaw, suffix);
    if (!Number.isFinite(value)) continue;

    if (unitRaw !== undefined && DURATION_UNITS.has(unitRaw)) {
      const parsedDur = extractDurations(`${numRaw} ${unitRaw}`)[0];
      if (parsedDur !== undefined) {
        addSimplePredicate({
          kind: "predicate",
          field,
          operator: mapComparator(compRaw),
          value: literal(parsedDur.seconds),
          unit: "seconds",
          valueKind: "duration"
        });
        claim(start, end);
        continue;
      }
    }

    const pred: GoalFilterPredicate = {
      kind: "predicate",
      field,
      operator: mapComparator(compRaw),
      value: literal(value),
      ...(unitRaw !== undefined && !RESERVED_NON_METRIC_UNITS.has(unitRaw) ? { unit: unitRaw } : {}),
      valueKind: "number"
    };
    addSimplePredicate(pred);
    claim(start, end);
  }

  // 8. Suffix metric predicates (`at least 20 points`, `worth at least 1 quest point`, `over 10k downloads`).
  for (const match of text.matchAll(SUFFIX_METRIC_CMP_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const fullEnd = start + match[0].length;
    const compRaw = match[1] ?? "";
    const numRaw = match[2] ?? "";
    const suffix = match[3];
    const firstUnit = (match[4] ?? "").toLowerCase();
    const secondUnit = match[5]?.toLowerCase();
    if (RESERVED_NON_METRIC_UNITS.has(firstUnit)) continue;

    const useTwoWordUnit =
      secondUnit !== undefined &&
      !RESERVED_NON_METRIC_UNITS.has(secondUnit) &&
      (TWO_WORD_METRIC_TAILS.has(secondUnit) ||
        knownFields?.some(
          (col) => canonicalSingularKey(col) === canonicalSingularKey(`${firstUnit} ${secondUnit}`)
        ) === true);

    const end = useTwoWordUnit
      ? fullEnd
      : start + (match[5] !== undefined ? match[0].replace(/\s+[a-zA-Z0-9_-]+$/u, "").length : match[0].length);
    if (isClaimed([start, end])) continue;

    const value = parseFormattedNumber(numRaw, suffix);
    if (!Number.isFinite(value)) continue;

    if (!useTwoWordUnit && DURATION_UNITS.has(firstUnit)) {
      const parsedDur = extractDurations(`${numRaw} ${firstUnit}`)[0];
      if (parsedDur !== undefined) {
        addSimplePredicate({
          kind: "predicate",
          field: "duration",
          operator: mapComparator(compRaw),
          value: literal(parsedDur.seconds),
          unit: "seconds",
          valueKind: "duration"
        });
        claim(start, end);
        continue;
      }
    }

    const rawUnit = useTwoWordUnit ? `${firstUnit} ${secondUnit}` : firstUnit;
    const normalizedUnit = normalizeIdentifier(rawUnit);
    if (!/^[a-z][a-z0-9_]*$/u.test(normalizedUnit)) continue;
    const field = alignFieldWithKnownColumns(normalizedUnit, knownFields);
    addSimplePredicate({
      kind: "predicate",
      field,
      operator: mapComparator(compRaw),
      value: literal(value),
      unit: normalizedUnit,
      valueKind: "number"
    });
    claim(start, end);
  }

  // 9. `<num>+ <metric>` or `<num> or more <metric>` (`20+ points`, `5 or more comments`).
  for (const match of text.matchAll(NUM_PLUS_METRIC_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const numRaw = match[2] ?? "";
    const suffix = match[3];
    const dirWord = match[4]?.toLowerCase();
    const unitRaw = (match[5] ?? "").toLowerCase();
    if (RESERVED_NON_METRIC_UNITS.has(unitRaw)) continue;
    const value = parseFormattedNumber(numRaw, suffix);
    if (!Number.isFinite(value)) continue;
    const isUpper = dirWord !== undefined && (dirWord === "fewer" || dirWord === "less" || dirWord === "lower" || dirWord === "under" || dirWord === "below");
    const field = alignFieldWithKnownColumns(normalizeIdentifier(unitRaw), knownFields);
    addSimplePredicate({
      kind: "predicate",
      field,
      operator: isUpper ? "lte" : "gte",
      value: literal(value),
      unit: field,
      valueKind: "number"
    });
    claim(start, end);
  }
  }

  checkGenericNumericContradictions(flatPredicates, contradictions);

  const filterExpr: GoalFilterExpr | undefined =
    exprs.length === 0
      ? undefined
      : exprs.length === 1
        ? exprs[0]!
        : { kind: "and", exprs };

  return {
    predicates: flatPredicates,
    conjunctiveConstraints: conjunctivePredicates.map(predicateToConstraint),
    ...(filterExpr !== undefined ? { filterExpr } : {}),
    consumedRanges,
    consumedSpans,
    contradictions,
    trace
  };
}
