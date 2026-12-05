import type { JsonObject } from "../../core/index.ts";
import { MODEL_VIEW_PREVIEW_LEFT_OUT, MODEL_VIEW_PREVIEW_ROWS } from "./view-allowance.ts";

/** Column descriptor input for building a compact model-facing preview. */
export type ModelViewResultColumnInput = {
  id: string;
  label?: string;
  type?: string;
};

/** Per-condition or per-filter left-out label list summarized in a compact model preview. */
export type ModelViewResultLeftOutGroup = {
  condition: string;
  leftOut: number;
  leftOutOnlyByThis: readonly string[];
};

/** Compact model preview produced from full kept result rows and full left-out evidence without mutating either. */
export type ModelViewResultPreview = {
  columnTypes: JsonObject[];
  shown: number;
  rows: JsonObject[];
  rowsNotShown?: number;
  conditions?: JsonObject[];
  filters?: JsonObject[];
  coverage?: JsonObject;
  note?: string;
};

/**
 * Formats a compact preview of result-processing output for the model (counts,
 * column names/types, a small sample of rows and a small sample of left-out
 * labels) while keeping 100% of rows and judge evidence intact in datasets.
 */
export function modelViewResultPreview(input: {
  rows: readonly JsonObject[];
  columns: readonly ModelViewResultColumnInput[];
  conditions?: readonly ModelViewResultLeftOutGroup[];
  filters?: readonly ModelViewResultLeftOutGroup[];
  completeCoverage?: boolean;
}): ModelViewResultPreview {
  const columnTypes = input.columns.map(({ id, label, type }): JsonObject => ({
    name: id,
    ...(label !== undefined && label !== id ? { label } : {}),
    type: type ?? inferColumnType(id, input.rows)
  }));
  const previewRows = input.rows.slice(0, MODEL_VIEW_PREVIEW_ROWS) as JsonObject[];
  const rowsNotShown = input.rows.length - previewRows.length;
  const parts: string[] = [];
  if (input.completeCoverage) {
    parts.push("All source rows across all parts were captured (coverage.complete: true); no paging call is needed.");
  }
  if (rowsNotShown > 0) {
    parts.push(`Showing the first ${previewRows.length} of ${input.rows.length} kept rows as a compact preview; all ${input.rows.length} kept rows stay stored in the result dataset.`);
  }
  return {
    columnTypes,
    shown: previewRows.length,
    rows: previewRows,
    ...(rowsNotShown > 0 ? { rowsNotShown } : {}),
    ...(input.conditions?.length ? { conditions: input.conditions.map(compactGroup) } : {}),
    ...(input.filters?.length ? { filters: input.filters.map(compactGroup) } : {}),
    ...(input.completeCoverage ? { coverage: { complete: true, allPartsCaptured: true } } : {}),
    ...(parts.length > 0 ? { note: parts.join(" ") } : {})
  };
}

function compactGroup(group: ModelViewResultLeftOutGroup): JsonObject {
  const sample = group.leftOutOnlyByThis.slice(0, MODEL_VIEW_PREVIEW_LEFT_OUT);
  const hidden = group.leftOutOnlyByThis.length - sample.length;
  return {
    condition: group.condition,
    leftOut: group.leftOut,
    leftOutOnlyByThis: sample,
    ...(hidden > 0 ? { leftOutOnlyByThisNotShown: hidden } : {})
  };
}

function inferColumnType(id: string, rows: readonly JsonObject[]): string {
  const found = new Set<string>();
  for (const row of rows) {
    const value = row[id];
    if (value !== undefined && value !== null) found.add(typeof value === "object" ? "json" : typeof value);
  }
  if (found.size === 0) return "unknown";
  if (found.size === 1) return [...found][0]!;
  return "mixed";
}
