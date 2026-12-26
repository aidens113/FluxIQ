import type { ExtractDataGoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";

/** Classification of a deterministic batch quality defect detected on extracted rows. */
export type QualityDefectKind =
  | "empty_filtered_result"
  | "column_collapse"
  | "unparseable_numeric_field";

/** Structured diagnostic describing a single output quality defect. */
export type QualityDefect = {
  readonly kind: QualityDefectKind;
  readonly severity: "warning" | "error";
  readonly fields: readonly string[];
  readonly message: string;
  readonly ratio?: number;
};

/** Aggregated result returned by `evaluateExtractQuality`. */
export type OutputQualityReport = {
  readonly ok: boolean;
  readonly defects: readonly QualityDefect[];
};

const COLLAPSE_MIN_ROWS = 3;
const COLLAPSE_MATCH_RATIO_THRESHOLD = 0.8;
const RATIO_PRECISION = 10_000;

const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["title", "name", "heading", "label", "model"],
  ["url", "href", "link", "address"],
  ["description", "summary", "snippet", "excerpt"],
  ["price", "cost", "amount"],
  ["points", "score", "rating"],
  ["author", "creator", "by"],
  ["date", "time", "timestamp"]
];

const SYNONYM_GROUP_BY_FIELD = new Map<string, number>();
for (let groupIndex = 0; groupIndex < SYNONYM_GROUPS.length; groupIndex += 1) {
  for (const field of SYNONYM_GROUPS[groupIndex]!) {
    SYNONYM_GROUP_BY_FIELD.set(field, groupIndex);
  }
}

const NON_NUMERIC_SUFFIX_TOKENS = new Set<string>([
  "url", "href", "ref", "id", "name", "label", "text", "code", "note", "desc",
  "description", "title", "type", "status", "mode", "unit", "currency", "symbol",
  "range", "tier", "level", "grade", "class", "kind", "format", "key", "path"
]);

const NUMERIC_FIELD_TOKENS = new Set<string>([
  "price", "cost", "salary", "wage", "revenue", "fee", "budget", "amount", "subtotal",
  "rating", "stars", "points", "score", "count", "quantity", "qty", "percent",
  "percentage", "rank", "comments", "replies", "votes", "reviews", "discount",
  "weight", "height", "width", "length", "age"
]);

const CURRENCY_FIELD_TOKENS = new Set<string>([
  "price", "cost", "fee", "amount", "subtotal"
]);

const NUMERIC_VALUE_RE = /(?:^|[^A-Za-z])\d/;

function roundRatio(value: number): number {
  return Math.round(value * RATIO_PRECISION) / RATIO_PRECISION;
}

function splitFieldTokens(field: string): readonly string[] {
  return field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((part) => part.toLowerCase())
    .filter((part) => part.length > 0);
}

function areSynonymousFields(left: string, right: string): boolean {
  const leftNorm = left.trim().toLowerCase();
  const rightNorm = right.trim().toLowerCase();
  if (leftNorm === rightNorm) return true;
  const leftGroup = SYNONYM_GROUP_BY_FIELD.get(leftNorm);
  const rightGroup = SYNONYM_GROUP_BY_FIELD.get(rightNorm);
  return leftGroup !== undefined && leftGroup === rightGroup;
}

function classifyNumericField(field: string): "none" | "numeric" | "currency" {
  const tokens = splitFieldTokens(field);
  if (tokens.length === 0) return "none";
  const last = tokens[tokens.length - 1]!;
  if (NON_NUMERIC_SUFFIX_TOKENS.has(last)) return "none";
  let isCurrency = false;
  let isNumeric = false;
  for (const token of tokens) {
    if (CURRENCY_FIELD_TOKENS.has(token)) {
      isCurrency = true;
      isNumeric = true;
    } else if (NUMERIC_FIELD_TOKENS.has(token)) {
      isNumeric = true;
    }
  }
  if (isCurrency) return "currency";
  return isNumeric ? "numeric" : "none";
}

function normalizeComparableScalar(value: JsonValue | undefined): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
    return normalized.length > 0 ? normalized : undefined;
  }
  return undefined;
}

function isParseableNumericValue(value: JsonValue | undefined, kind: "numeric" | "currency"): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (kind === "currency" && trimmed.toLowerCase() === "free") return true;
  return NUMERIC_VALUE_RE.test(trimmed);
}

/**
 * Runs deterministic, domain-neutral batch quality checks over shaped `extract_data` rows:
 * detects catastrophic column collapse on multi-row results (>= 3 rows, >= 80% identical
 * values across distinct non-synonymous fields) and requested numeric/currency/rating
 * fields with 0% parseable values when non-empty rows exist.
 */
export function evaluateExtractQuality(params: {
  readonly goal: ExtractDataGoalSpec;
  readonly rows: readonly JsonObject[];
  readonly filteredRows: readonly JsonObject[];
}): OutputQualityReport {
  const { goal, rows, filteredRows } = params;
  const targetRows = filteredRows.length >= COLLAPSE_MIN_ROWS ? filteredRows : rows;
  const numericTargetRows = filteredRows.length > 0 ? filteredRows : rows;
  const defects: QualityDefect[] = [];

  const uniqueFields: string[] = [];
  const seenNormalized = new Set<string>();
  for (const rawField of goal.fields) {
    const trimmed = rawField.trim();
    const norm = trimmed.toLowerCase();
    if (trimmed.length === 0 || seenNormalized.has(norm)) continue;
    seenNormalized.add(norm);
    uniqueFields.push(trimmed);
  }

  if (targetRows.length >= COLLAPSE_MIN_ROWS && uniqueFields.length >= 2) {
    for (let leftIdx = 0; leftIdx < uniqueFields.length; leftIdx += 1) {
      const leftField = uniqueFields[leftIdx]!;
      for (let rightIdx = leftIdx + 1; rightIdx < uniqueFields.length; rightIdx += 1) {
        const rightField = uniqueFields[rightIdx]!;
        if (areSynonymousFields(leftField, rightField)) continue;
        let compared = 0;
        let matched = 0;
        for (const row of targetRows) {
          const leftVal = normalizeComparableScalar(row[leftField]);
          const rightVal = normalizeComparableScalar(row[rightField]);
          if (leftVal === undefined || rightVal === undefined) continue;
          compared += 1;
          if (leftVal === rightVal) matched += 1;
        }
        if (compared < COLLAPSE_MIN_ROWS) continue;
        const ratio = roundRatio(matched / compared);
        if (ratio >= COLLAPSE_MATCH_RATIO_THRESHOLD) {
          defects.push({
            kind: "column_collapse",
            severity: "error",
            fields: [leftField, rightField],
            ratio,
            message: `Distinct requested fields "${leftField}" and "${rightField}" resolved to identical values in ${String(matched)}/${String(compared)} row(s) (${String(Math.round(ratio * 100))}%).`
          });
        }
      }
    }
  }

  if (numericTargetRows.length > 0) {
    for (const field of uniqueFields) {
      const numericKind = classifyNumericField(field);
      if (numericKind === "none") continue;
      let nonEmpty = 0;
      let parseable = 0;
      for (const row of numericTargetRows) {
        const value = row[field];
        const isNonEmpty =
          (typeof value === "number" && Number.isFinite(value)) ||
          (typeof value === "string" && value.trim().length > 0);
        if (!isNonEmpty) continue;
        nonEmpty += 1;
        if (isParseableNumericValue(value, numericKind)) parseable += 1;
      }
      if (nonEmpty > 0 && parseable === 0) {
        defects.push({
          kind: "unparseable_numeric_field",
          severity: "error",
          fields: [field],
          ratio: 0,
          message: `Requested ${numericKind} field "${field}" had 0/${String(nonEmpty)} parseable numeric value(s).`
        });
      }
    }
  }

  return {
    ok: defects.every((defect) => defect.severity !== "error"),
    defects
  };
}
