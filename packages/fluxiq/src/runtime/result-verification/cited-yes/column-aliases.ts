import { automationStudioRecordDerivedValue, type AutomationStudioRecordProcessing } from "@fluxiq/contracts/automation";
import type { JsonValue } from "../../../core/index.ts";
import { AutomationStudioRequestRowHandle } from "../request-rows/index.ts";
import type { CitedStoredRowContext } from "./summary-context.ts";

type DeriveSpec = NonNullable<AutomationStudioRecordProcessing["derive"]>[number];

const fold = AutomationStudioRequestRowHandle.fold;
const STRIPPABLE_SUFFIXES = new Set(["num", "number", "count", "val", "value", "date", "text", "str", "raw", "key", "id"]);

function bareColumnName(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function stemWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((token) => token.length > 0);
}

function strippedStem(text: string): string[] {
  const words = stemWords(text);
  while (words.length > 1 && STRIPPABLE_SUFFIXES.has(words.at(-1)!)) words.pop();
  return words;
}

function stemMatches(one: string, other: string): boolean {
  if (bareColumnName(one) === bareColumnName(other)) return true;
  const a = strippedStem(one);
  const b = strippedStem(other);
  return a.length > 0 && a.length === b.length && a.every((token, index) => token === b[index]);
}

function cellString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

function deriveValueMatches(
  rawRow: Record<string, JsonValue | undefined>,
  deriveSpecs: readonly DeriveSpec[],
  fromOrId: string,
  expectedFolded: string,
  referenceNow: number
): boolean {
  for (const spec of deriveSpecs) {
    if (spec.from !== fromOrId && spec.id !== fromOrId) continue;
    const derived = automationStudioRecordDerivedValue(rawRow as Record<string, JsonValue>, spec, referenceNow);
    const text = cellString(derived);
    if (text && fold(text) === expectedFolded) return true;
  }
  return false;
}

function unitSuffixedValueMatches(cell: string, citedValue: string, citedColumn: string): boolean {
  const cellFold = fold(cell);
  const valFold = fold(citedValue);
  if (!valFold || cellFold === valFold) return cellFold === valFold;
  if (!cellFold.startsWith(`${valFold} `)) return false;
  const remainderWords = stemWords(cellFold.slice(valFold.length));
  const colWords = strippedStem(citedColumn);
  return colWords.some((word) => remainderWords.some((rem) => rem.startsWith(word) || word.startsWith(rem)));
}

/**
 * Matches a cited column + value against stored cells, derived columns, kept processed rows,
 * column labels, read field renames, bindings, and unit-bearing structural cells.
 */
export function automationStudioResultResolveCitationColumnMatch(
  ctx: CitedStoredRowContext,
  citedColumn: string,
  citedValue: string
): "matched" | "no_column" | "wrong_value" {
  const colBare = bareColumnName(citedColumn);
  const expected = fold(citedValue);
  const { row, rawRow, keptRow, aliases, deriveSpecs, referenceNow } = ctx;

  const directKeys = Object.keys(row.cells).filter((key) => bareColumnName(key) === colBare);
  if (directKeys.length) {
    for (const key of directKeys) {
      if (fold(row.cells[key]!) === expected) return "matched";
      if (deriveValueMatches(rawRow, deriveSpecs, key, expected, referenceNow)) return "matched";
    }
    return "wrong_value";
  }

  let sawCandidateColumn = false;
  if (keptRow) {
    const keptMatches = Object.entries(keptRow).filter(([key]) => stemMatches(key, citedColumn));
    if (keptMatches.length) {
      sawCandidateColumn = true;
      for (const [key, cell] of keptMatches) {
        const text = cellString(cell);
        if (text && fold(text) === expected) return "matched";
        if (deriveValueMatches(rawRow, deriveSpecs, key, expected, referenceNow)) return "matched";
      }
    }
  }

  for (const spec of deriveSpecs) {
    if (!stemMatches(spec.id, citedColumn)) continue;
    const rawFrom = row.cells[spec.from];
    if (rawFrom === undefined && !Object.hasOwn(rawRow, spec.from)) continue;
    sawCandidateColumn = true;
    const derived = automationStudioRecordDerivedValue(rawRow as Record<string, JsonValue>, spec, referenceNow);
    const derivedText = cellString(derived);
    if (derivedText && fold(derivedText) === expected) return "matched";
    if (rawFrom !== undefined && fold(rawFrom) === expected) return "matched";
  }

  const aliasTargets = new Set<string>();
  for (const [aliasKey, targets] of aliases) {
    if (stemMatches(aliasKey, citedColumn)) {
      for (const target of targets) aliasTargets.add(target);
    }
  }
  for (const target of aliasTargets) {
    const matchedKey = Object.keys(row.cells).find((key) => bareColumnName(key) === bareColumnName(target));
    if (!matchedKey) continue;
    sawCandidateColumn = true;
    const cell = row.cells[matchedKey]!;
    if (fold(cell) === expected) return "matched";
    if (deriveValueMatches(rawRow, deriveSpecs, matchedKey, expected, referenceNow)) return "matched";
    if (unitSuffixedValueMatches(cell, citedValue, citedColumn)) return "matched";
  }

  if (!sawCandidateColumn) {
    for (const [key, cell] of Object.entries(row.cells)) {
      if (/_/u.test(key) && /^[\d.,]+$/u.test(expected) && unitSuffixedValueMatches(cell, citedValue, citedColumn)) {
        return "matched";
      }
    }
  }

  return sawCandidateColumn ? "wrong_value" : "no_column";
}
