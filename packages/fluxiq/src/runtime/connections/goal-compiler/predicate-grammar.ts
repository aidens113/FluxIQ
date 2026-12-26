import type {
  FactTerm,
  GoalConstraintOperator,
  GoalFilterExpr,
  GoalFilterPredicate
} from "@fluxiq/contracts/connections";
import { parseFormattedNumber } from "../grounding/index.ts";
import type { TextRange } from "./clause-splitter.ts";

export type ExtendedPredicateAdd = (predicate: GoalFilterPredicate, label?: string) => void;

export type ExtendedPredicateContext = {
  readonly text: string;
  readonly knownFields?: readonly string[];
  readonly isClaimed: (range: TextRange) => boolean;
  readonly claim: (start: number, end: number) => void;
  readonly addPredicate: ExtendedPredicateAdd;
  readonly addExpr: (expr: GoalFilterExpr, label: string) => void;
};

const OPT_PAREN_EXAMPLE_SRC = "(?:\\s*\\(\\s*(?:such\\s+as|e\\.g\\.|i\\.e\\.|including)\\s+[^()]{1,48}\\))?";
const OPT_PAREN_SHOWN_SRC = "(?:\\s+shown\\s+in\\s+parentheses)?";
const OPT_CASE_MODE_SRC = "(?:\\s*\\(\\s*case[- ]?(in)?sensitive\\s*\\))?";
const NUM_EXT_SRC = "((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|\\.\\d+)([kKmMbBtT])?(%)?";

const YEAR_BETWEEN_RE =
  /\b(?:(?:awarded|released|published|created|founded|started|ended|updated|born|died|inscribed|built|issued|launched|opened|enacted|passed|adopted|produced|made)\s+)?between\s+(\d{4})\s+and\s+(\d{4})(?:\s*\(?\s*inclusive\s*\)?)?\b/giu;

const YEAR_FIELD_BOUND_RE =
  /\b(?:whose\s+|where\s+)?([a-zA-Z][a-zA-Z0-9_]*(?:\s+(?!is\b|are\b|was\b|in\b)[a-zA-Z][a-zA-Z0-9_]*){0,2})\s+(?:(?:is|are|was)\s+)?(\d{4})\s+or\s+(later|newer|after|earlier|older|before)\b/giu;

const YEAR_VERB_BOUND_RE =
  /\b(?:(?:who|that|which)\s+)?(?:released|published|awarded|created|founded|started|ended|updated|born|died|inscribed|built|issued|launched|opened|enacted|passed|adopted|assumed\s+[a-zA-Z]+)\s+(?:in\s+|from\s+)?(\d{4})\s+or\s+(later|newer|after|earlier|older|before)\b/giu;

const SIGN_PREDICATE_RE =
  /\b(?:whose|where)\s+([a-zA-Z0-9][a-zA-Z0-9_]*(?:\s+(?!is\b|are\b|whose\b|where\b)[a-zA-Z0-9][a-zA-Z0-9_]*){0,3})\s+(?:is|are)\s+(positive|negative)(?:\s*\(\s*(greater|less)\s+than\s+0(%?)\s*\))?/giu;

const FIELD_OR_BOUND_RE = new RegExp(
  `\\b(?:(?:whose|where)\\s+([a-zA-Z0-9][a-zA-Z0-9_]*(?:\\s+(?!is\\b|are\\b|of\\b|has\\b|have\\b|whose\\b|where\\b)[a-zA-Z0-9][a-zA-Z0-9_]*){0,4})\\s+(?:is|are|of)\\s+|(?:that\\s+)?(?:requires?|has|have|having|with)\\s+(?:a|an|the)?\\s*([a-zA-Z0-9][a-zA-Z0-9_]*(?:\\s+(?!of\\b|is\\b|are\\b|at\\b|that\\b|with\\b|has\\b|have\\b)[a-zA-Z0-9][a-zA-Z0-9_]*){0,4})\\s+of\\s+)${NUM_EXT_SRC}\\s+or\\s+(higher|more|above|greater|later|lower|less|fewer|below|earlier)${OPT_PAREN_EXAMPLE_SRC}`,
  "giu"
);

const FIELD_COMPARATOR_EXT_RE = new RegExp(
  `\\b(?:whose|where|with|having|has|have)\\s+(?:a|an|the)?\\s*([a-zA-Z0-9][a-zA-Z0-9_]*(?:\\s+(?!is\\b|are\\b|of\\b|at\\b|whose\\b|where\\b|with\\b|and\\b|or\\b)[a-zA-Z0-9][a-zA-Z0-9_]*){0,4})(?:\\s+per\\s+\\d+(?:\\.\\d+)?\\s+[a-zA-Z]{2,8})?\\s+(?:is|are|of)\\s+(at\\s+least|at\\s+most|no\\s+less\\s+than|no\\s+more\\s+than|greater\\s+than|more\\s+than|less\\s+than|fewer\\s+than|over|above|under|below|>=|<=|>|<|=)\\s+${NUM_EXT_SRC}(?:\\s+(?:meters?|km|miles?|feet|ft|kg|lbs?|grams?|ms|hz|gb|mb|tb|bytes?))?${OPT_PAREN_EXAMPLE_SRC}`,
  "giu"
);

const IMPORTED_BY_METRIC_RE = new RegExp(
  `\\b([a-zA-Z]+ed\\s+by)\\s+(at\\s+least|at\\s+most|more\\s+than|greater\\s+than|over|above|under|below|less\\s+than|fewer\\s+than|>=|<=|>|<)\\s+${NUM_EXT_SRC}(?:\\s+[a-zA-Z][a-zA-Z0-9_-]{1,24})?`,
  "giu"
);

const SUFFIX_METRIC_SHOWN_RE = new RegExp(
  `(?<![$€£¥]\\s*)\\b(at\\s+least|at\\s+most|more\\s+than|greater\\s+than|over|above|under|below|less\\s+than|fewer\\s+than|>=|<=|>|<)\\s+${NUM_EXT_SRC}\\s+(?:(total|unique|active|net|monthly|annual|daily|weekly|public|open|verified|valid)\\s+)?([a-zA-Z][a-zA-Z0-9_-]{1,24})${OPT_PAREN_SHOWN_SRC}`,
  "giu"
);

const STARTS_WITH_PRED_RE = new RegExp(
  `\\b(?:whose|where)\\s+([a-zA-Z][a-zA-Z0-9_ ]{0,32}?)\\s+(?:starts|begins)\\s+with(?:\\s+(?:the\\s+)?(?:letter|character|prefix|word|string|term)s?)?\\s+((?:'[^']+'|"[^"]+"|[A-Za-z0-9][A-Za-z0-9_-]*)(?:\\s*(?:,\\s*(?:or|and)?\\s*|\\s+(?:or|and)\\s+)(?:'[^']+'|"[^"]+"|[A-Za-z0-9][A-Za-z0-9_-]*))*)${OPT_CASE_MODE_SRC}`,
  "giu"
);

const LISTS_AMONG_PRED_RE =
  /\b(?:that\s+)?(?:lists?|offers?|supports?|includes?|provides?)\s+((?:'[^']+'|"[^"]+"|[A-Za-z0-9][A-Za-z0-9+.#-]*)(?:\s*(?:,\s*(?:or|and)?\s*|\s+(?:or|and)\s+)(?:'[^']+'|"[^"]+"|[A-Za-z0-9][A-Za-z0-9+.#-]*))*)\s+(?:among|in)\s+(?:its|their|the)\s+(?:[a-z]+\s+){0,2}([a-zA-Z][a-zA-Z0-9_-]{1,24})\b/giu;

const REPORTED_FREQ_PRED_RE =
  /\breported\s+(?:at|with|in)\s+(?:an?|the)\s+([A-Z][a-zA-Z0-9_-]*|[a-z]{3,20})\s+([a-zA-Z][a-zA-Z0-9_-]{2,24})\b/giu;

const LABELED_AS_PRED_RE =
  /\b(?:designated|marked|labeled|labelled|classified|tagged)\s+(?:as\s+)?((?:'[^']+'|"[^"]+"|[A-Z][a-zA-Z0-9_-]*)(?:\s*(?:,\s*(?:or|and)?\s*|\s+(?:or|and)\s+)(?:'[^']+'|"[^"]+"|[A-Z][a-zA-Z0-9_-]*))*)(?=\s*(?:[,;.!?()]|\band\s+(?:return|give|provide|extract|list|collect|sort|filter|keep)\b|\bas\s+a\b|\bwith\b|\bin\s+(?:page|table|rank|result|chronological)\s+order\b|$))/giu;

const SEMANTIC_CLAIM_PRED_RE =
  /\bthat\s+(?:indicate|indicates|state|states|specify|specifies|confirm|confirms|display|displays|show|shows)\s+((?:(?!\b(?:and\s+(?:return|give|extract|list|sort|filter|open|email|send|delete|publish|buy|purchase|submit|compare|compute|calculate))\b)[^,.;!?]){2,72}?)(?=\s*(?:[,.;!?]|\bdedup|\bwith\s+columns?\b|\bas\s+a\b|\bin\s+(?:page|table|rank|result|chronological)\s+order\b|\band\s+(?:return|give|extract|list|sort|filter|open)\b|$))/giu;

const FORBIDDEN_SEMANTIC_WORDS = new Set([
  "email", "send", "notify", "delete", "remove", "publish", "deploy", "submit",
  "buy", "purchase", "order", "compare", "compute", "calculate", "average",
  "median", "sum", "exceed", "survived", "audit", "baseline", "proprietary", "unknown"
]);

const RESERVED_SUFFIX_UNITS = new Set([
  "page", "pages", "batch", "batches", "slice", "slices", "time", "times",
  "item", "items", "unit", "units", "copy", "copies", "pack", "packs",
  "piece", "pieces", "pc", "pcs", "percent", "pct",
  "usd", "eur", "gbp", "cad", "aud", "jpy", "chf", "nzd", "inr",
  "dollar", "dollars", "euro", "euros", "pound", "pounds",
  "and", "or", "with", "that", "which", "from", "to", "in", "on", "at",
  "by", "for", "of", "as", "is", "are", "the", "a", "an", "results",
  "records", "rows", "listings", "cards", "tiles", "blocks", "entries",
  "cheapest", "highest", "lowest", "newest", "oldest", "top", "first",
  "if", "when", "where", "then", "also", "keep", "keeping", "worth", "only"
]);

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function normalizeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]s$/u, "")
    .replace(/[^\w\s-]/gu, " ")
    .replace(/[\s-]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

function singularKey(raw: string): string {
  const flat = raw.toLowerCase().replace(/[_\s-]+/gu, "");
  return flat.endsWith("s") && flat.length > 2 ? flat.slice(0, -1) : flat;
}

function splitFieldTokens(raw: string): string[] {
  return raw
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((tok) => tok.length > 0 && tok !== "of" && tok !== "the" && tok !== "a" && tok !== "an" && tok !== "is" && tok !== "in");
}

function isTokenMatch(a: string, b: string): boolean {
  if (a === b || singularKey(a) === singularKey(b)) return true;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  return false;
}

/**
 * Aligns a normalized natural-language field phrase against explicit schema column names
 * using exact singular equality first, then conservative token-subset matching.
 */
export function alignPredicateField(rawField: string, knownFields?: readonly string[]): string {
  const normalized = normalizeId(rawField);
  if (knownFields === undefined || knownFields.length === 0) return normalized;
  const targetKey = singularKey(normalized);
  for (const col of knownFields) {
    if (singularKey(col) === targetKey) return col;
  }
  const rawTokens = splitFieldTokens(normalized);
  if (rawTokens.length === 0) return normalized;

  let bestCol: string | undefined;
  let bestScore = 0;
  for (const col of knownFields) {
    const colTokens = splitFieldTokens(col);
    if (colTokens.length === 0) continue;
    let hits = 0;
    for (const ct of colTokens) {
      if (rawTokens.some((rt) => isTokenMatch(rt, ct))) hits += 1;
    }
    if (hits === 0) continue;
    const colCoverage = hits / colTokens.length;
    const rawCoverage = hits / rawTokens.length;
    const score = hits * 2 + colCoverage + rawCoverage * 0.5;
    if (colCoverage >= 0.5 && (colTokens.length === 1 ? rawTokens.some((rt) => isTokenMatch(rt, colTokens[0]!)) : hits >= 2)) {
      if (score > bestScore) {
        bestScore = score;
        bestCol = col;
      }
    }
  }
  return bestCol ?? normalized;
}

function mapComp(raw: string): GoalConstraintOperator {
  const norm = raw.toLowerCase().replace(/\s+/gu, " ").trim();
  if (norm === ">=" || norm === "at least" || norm === "no less than" || norm.startsWith("min")) return "gte";
  if (norm === ">" || norm === "more than" || norm === "greater than" || norm === "over" || norm === "above") return "gt";
  if (norm === "<=" || norm === "at most" || norm === "no more than" || norm.startsWith("max")) return "lte";
  if (norm === "<" || norm === "less than" || norm === "fewer than" || norm === "under" || norm === "below") return "lt";
  return "eq";
}

function parseExtNumber(numRaw: string, suffix?: string): number {
  const clean = numRaw.startsWith(".") ? `0${numRaw}` : numRaw;
  return parseFormattedNumber(clean, suffix);
}

function parseSimpleTermList(raw: string): { readonly op: "and" | "or"; readonly values: readonly string[] } | undefined {
  const trimmed = raw.trim().replace(/[.!?]+$/u, "").trim();
  if (trimmed.length === 0) return undefined;
  const quotedItems: Array<{ readonly value: string; readonly start: number; readonly end: number }> = [];
  for (const m of trimmed.matchAll(/'([^']+)'|"([^"]+)"/gu)) {
    const val = (m[1] ?? m[2] ?? "").trim();
    if (m.index !== undefined && val.length > 0) {
      quotedItems.push({ value: val, start: m.index, end: m.index + m[0].length });
    }
  }
  if (quotedItems.length > 0) {
    let rem = trimmed;
    for (const q of [...quotedItems].reverse()) rem = `${rem.slice(0, q.start)} ${rem.slice(q.end)}`;
    const cleanRem = rem.replace(/,/gu, " ").trim().toLowerCase();
    if (cleanRem.length > 0 && !/^(?:(?:or|and)\s*)+$/u.test(cleanRem)) return undefined;
    const op: "and" | "or" = /\band\b/iu.test(cleanRem) && !/\bor\b/iu.test(cleanRem) ? "and" : "or";
    return { op, values: quotedItems.map((q) => q.value) };
  }
  const op: "and" | "or" = /\band\b/iu.test(trimmed) && !/\bor\b/iu.test(trimmed) ? "and" : "or";
  const parts = trimmed
    .split(/\s*(?:,\s*(?:or|and)\s+|,|\s+or\s+|\s+and\s+)\s*/iu)
    .map((entry) => entry.replace(/^['"]|['"]$/gu, "").trim())
    .filter((entry) => entry.length > 0);
  if (parts.length === 0) return undefined;
  if (parts.some((p) => p.toLowerCase().split(/\s+/u).some((w) => FORBIDDEN_SEMANTIC_WORDS.has(w)))) return undefined;
  return { op, values: parts };
}

function yearColumnFallback(knownFields?: readonly string[]): string {
  if (knownFields === undefined) return "year";
  const exact = knownFields.find((f) => /year/iu.test(f));
  return exact ?? "year";
}

function labelFieldForKeyword(keyword: string, knownFields?: readonly string[]): string {
  if (keyword === "designated") return alignPredicateField("designation", knownFields);
  if (keyword === "marked" || keyword === "labeled" || keyword === "labelled") {
    return alignPredicateField("status", knownFields);
  }
  if (keyword === "tagged") return alignPredicateField("tags", knownFields);
  return alignPredicateField("category", knownFields);
}

/**
 * Parses domain-neutral extended predicates: year ranges/bounds, `<field> N or higher`,
 * `is positive/negative`, leading-decimal & percentage bounds, `starts with`, multi-value
 * attribute/status/designation predicates, and safe semantic `that indicate/display ...` filters.
 */
export function parseExtendedPredicates(ctx: ExtendedPredicateContext): void {
  const { text, knownFields, isClaimed, claim, addPredicate, addExpr } = ctx;
  const hasDigit = /\d/u.test(text);

  if (hasDigit) {
    // 1. Year ranges: "awarded between 2015 and 2024 inclusive", "between 1955 and 1970 (inclusive)".
    for (const match of text.matchAll(YEAR_BETWEEN_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const low = Number.parseInt(match[1] ?? "", 10);
      const high = Number.parseInt(match[2] ?? "", 10);
      if (!Number.isInteger(low) || !Number.isInteger(high)) continue;
      const field = yearColumnFallback(knownFields);
      addPredicate({ kind: "predicate", field, operator: "gte", value: literal(low), valueKind: "number" });
      addPredicate({ kind: "predicate", field, operator: "lte", value: literal(high), valueKind: "number" });
      claim(start, end);
    }

    // 2. Verb + year bound FIRST so "who assumed office in 2019 or later" consumes `who` cleanly.
    for (const match of text.matchAll(YEAR_VERB_BOUND_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const year = Number.parseInt(match[1] ?? "", 10);
      const dir = (match[2] ?? "").toLowerCase();
      if (!Number.isInteger(year)) continue;
      const op: GoalConstraintOperator = dir === "earlier" || dir === "older" || dir === "before" ? "lte" : "gte";
      const rawLead = match[0].replace(/^(?:who|that|which)\s+/iu, "").split(/\s+(?:in|from|\d{4})\b/iu)[0] ?? "";
      const aligned = alignPredicateField(rawLead, knownFields);
      const field = knownFields?.includes(aligned) ? aligned : yearColumnFallback(knownFields);
      addPredicate({ kind: "predicate", field, operator: op, value: literal(year), valueKind: "number" });
      claim(start, end);
    }

    // 3. Field + year bound: "whose publication year is 2020 or later".
    for (const match of text.matchAll(YEAR_FIELD_BOUND_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const year = Number.parseInt(match[2] ?? "", 10);
      const dir = (match[3] ?? "").toLowerCase();
      if (!Number.isInteger(year)) continue;
      const op: GoalConstraintOperator = dir === "earlier" || dir === "older" || dir === "before" ? "lte" : "gte";
      const field = alignPredicateField(match[1] ?? "year", knownFields);
      addPredicate({ kind: "predicate", field, operator: op, value: literal(year), valueKind: "number" });
      claim(start, end);
    }

    // 4. Signed polarity: "whose 24h percentage change is positive (greater than 0%)".
    for (const match of text.matchAll(SIGN_PREDICATE_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const polarity = (match[2] ?? "").toLowerCase();
      const isPercent = match[4] === "%" || /percent/iu.test(match[1] ?? "");
      const field = alignPredicateField(match[1] ?? "", knownFields);
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(field)) continue;
      addPredicate({
        kind: "predicate",
        field,
        operator: polarity === "negative" ? "lt" : "gt",
        value: literal(0),
        ...(isPercent ? { unit: "percent" } : {}),
        valueKind: "number"
      });
      claim(start, end);
    }

    // 5. `<field> (is|of) <N> or (higher|lower|...)` with optional `(such as ...)` gloss.
    for (const match of text.matchAll(FIELD_OR_BOUND_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const rawField = (match[1] ?? match[2] ?? "").trim();
      if (rawField.length === 0 || /\b(?:price|cost|priced)\b/iu.test(rawField)) continue;
      const value = parseExtNumber(match[3] ?? "", match[4]);
      if (!Number.isFinite(value)) continue;
      const isPct = match[5] === "%";
      const dir = (match[6] ?? "").toLowerCase();
      const op: GoalConstraintOperator =
        dir === "lower" || dir === "less" || dir === "fewer" || dir === "below" || dir === "earlier" ? "lte" : "gte";
      const field = alignPredicateField(rawField, knownFields);
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(field)) continue;
      addPredicate({
        kind: "predicate",
        field,
        operator: op,
        value: literal(value),
        ...(isPct ? { unit: "percent" } : {}),
        valueKind: "number"
      });
      claim(start, end);
    }

    // 6. Extended field comparator: "spot rate per 1 EUR is greater than 10.0", "user score of at least 85%", "winning percentage of at least .500".
    for (const match of text.matchAll(FIELD_COMPARATOR_EXT_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const rawField = (match[1] ?? "").trim();
      if (rawField.length === 0 || /\b(?:price|cost|priced|rating|rated)\b/iu.test(rawField) && !/\bgeek\s+rating\b/iu.test(rawField)) {
        continue;
      }
      const value = parseExtNumber(match[3] ?? "", match[4]);
      if (!Number.isFinite(value)) continue;
      const isPct = match[5] === "%";
      const field = alignPredicateField(rawField, knownFields);
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(field)) continue;
      addPredicate({
        kind: "predicate",
        field,
        operator: mapComp(match[2] ?? ""),
        value: literal(value),
        ...(isPct ? { unit: "percent" } : {}),
        valueKind: "number"
      });
      claim(start, end);
    }

    // 7. Passive metric comparator: "imported by at least 100 packages".
    for (const match of text.matchAll(IMPORTED_BY_METRIC_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const value = parseExtNumber(match[3] ?? "", match[4]);
      if (!Number.isFinite(value)) continue;
      const isPct = match[5] === "%";
      const field = alignPredicateField(match[1] ?? "", knownFields);
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(field)) continue;
      addPredicate({
        kind: "predicate",
        field,
        operator: mapComp(match[2] ?? ""),
        value: literal(value),
        ...(isPct ? { unit: "percent" } : {}),
        valueKind: "number"
      });
      claim(start, end);
    }

    // 8. Modified suffix metric: "at least 500 total stars", "at least 500 downloads shown in parentheses".
    for (const match of text.matchAll(SUFFIX_METRIC_SHOWN_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const unitWord = (match[6] ?? "").toLowerCase();
      if (match[5] === undefined && !/shown\s+in\s+parentheses/iu.test(match[0])) continue;
      if (RESERVED_SUFFIX_UNITS.has(unitWord)) continue;
      const value = parseExtNumber(match[2] ?? "", match[3]);
      if (!Number.isFinite(value)) continue;
      const isPct = match[4] === "%";
      const field = alignPredicateField(unitWord, knownFields);
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(field)) continue;
      addPredicate({
        kind: "predicate",
        field,
        operator: mapComp(match[1] ?? ""),
        value: literal(value),
        unit: isPct ? "percent" : normalizeId(unitWord),
        valueKind: "number"
      });
      claim(start, end);
    }
  }

  // 9. Prefix text predicates: "whose name starts with the letter 'S' or 'T' (case-insensitive)".
  if (/\b(?:starts|begins)\s+with\b/iu.test(text)) {
    for (const match of text.matchAll(STARTS_WITH_PRED_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const field = alignPredicateField(match[1] ?? "", knownFields);
      const terms = parseSimpleTermList(match[2] ?? "");
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/u.test(field) || terms === undefined) continue;
      const preds: GoalFilterPredicate[] = terms.values.map((val) => ({
        kind: "predicate",
        field,
        operator: "matches_concept",
        value: literal(`starts with ${val}`),
        valueKind: "text"
      }));
      const expr: GoalFilterExpr = preds.length === 1 ? preds[0]! : { kind: terms.op, exprs: preds };
      addExpr(expr, `filter:${field} starts_with (${terms.values.join(` ${terms.op} `)})`);
      claim(start, end);
    }
  }

  // 10. Multi-value list containment: "lists CSV or JSON among its available data formats".
  if (/\b(?:among|in)\s+(?:its|their|the)\b/iu.test(text)) {
    for (const match of text.matchAll(LISTS_AMONG_PRED_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const terms = parseSimpleTermList(match[1] ?? "");
      const rawField = match[2] ?? "";
      if (terms === undefined || rawField.length === 0) continue;
      const field = alignPredicateField(rawField, knownFields);
      const preds: GoalFilterPredicate[] = terms.values.map((val) => ({
        kind: "predicate",
        field,
        operator: "contains",
        value: literal(val),
        valueKind: "text"
      }));
      const expr: GoalFilterExpr = preds.length === 1 ? preds[0]! : { kind: terms.op, exprs: preds };
      addExpr(expr, `filter:${field} contains (${terms.values.join(` ${terms.op} `)})`);
      claim(start, end);
    }
  }

  // 11. Reported frequency / attribute: "reported at a Monthly frequency".
  if (/\breported\s+(?:at|with|in)\b/iu.test(text)) {
    for (const match of text.matchAll(REPORTED_FREQ_PRED_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const val = (match[1] ?? "").trim();
      const rawField = (match[2] ?? "").trim();
      if (val.length === 0 || rawField.length === 0) continue;
      const field = alignPredicateField(rawField, knownFields);
      addPredicate({ kind: "predicate", field, operator: "eq", value: literal(val), valueKind: "text" });
      claim(start, end);
    }
  }

  // 12. Status / designation / marking: "marked Complete", "designated as 'National Park' or 'National Monument'".
  if (/\b(?:designated|marked|labeled|labelled|classified)\b/iu.test(text)) {
    for (const match of text.matchAll(LABELED_AS_PRED_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const lead = (match[0].split(/\s+/u)[0] ?? "").toLowerCase();
      const terms = parseSimpleTermList(match[1] ?? "");
      if (terms === undefined) continue;
      const field = labelFieldForKeyword(lead, knownFields);
      const preds: GoalFilterPredicate[] = terms.values.map((val) => ({
        kind: "predicate",
        field,
        operator: "eq",
        value: literal(val),
        valueKind: "text"
      }));
      const expr: GoalFilterExpr = preds.length === 1 ? preds[0]! : { kind: terms.op, exprs: preds };
      addExpr(expr, `filter:${field} eq (${terms.values.join(` ${terms.op} `)})`);
      claim(start, end);
    }
  }

  // 13. Safe semantic row claim: "that indicate they charge no publication fees", "that display a salary range".
  if (/\bthat\s+(?:indicate|state|specify|confirm|display|show)/iu.test(text)) {
    for (const match of text.matchAll(SEMANTIC_CLAIM_PRED_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const phrase = (match[1] ?? "").trim();
      const words = phrase.toLowerCase().split(/\s+/u);
      if (phrase.length === 0 || words.some((w) => FORBIDDEN_SEMANTIC_WORDS.has(w))) continue;
      // Leave explicit numeric/price range clauses ("that show a price between $100 and $600") to `constraint-parser.ts`.
      if (/[$€£¥]|\bbetween\s+\d|\bunder\s+\d|\bover\s+\d|\bat\s+least\s+\d/iu.test(phrase)) continue;
      addPredicate({
        kind: "predicate",
        field: "label",
        operator: "matches_concept",
        value: literal(phrase),
        valueKind: "text"
      });
      claim(start, end);
    }
  }
}
