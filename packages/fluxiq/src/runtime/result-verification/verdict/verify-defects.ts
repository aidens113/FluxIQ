import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationStudioLlmDiagnosisFields } from "../../llm/index.ts";
import type { AutomationStudioRunResultSummary } from "../contracts/index.ts";
import {
  automationStudioResultCitedSummaryContext,
  automationStudioResultResolveCitationColumnMatch,
  type CitedStoredRowContext,
  type CitedSummaryInput
} from "../cited-yes/index.ts";
import { automationStudioResultReadWorkingSets } from "../read-account/index.ts";
import { AutomationStudioRequestRowHandle, AutomationStudioRequestRowId, automationStudioRequestRowValuesAgree } from "../request-rows/index.ts";

export type AutomationStudioDefectVerificationSummary = CitedSummaryInput & {
  totalRecordCount?: number | undefined;
};

export type AutomationStudioDroppedDefectReason =
  | "not_in_kept_rows"
  | "asked_missing_already_kept"
  | "where_absent_verified";

export type AutomationStudioVerifiedDefectsResult = {
  defects: unknown[];
  dropped: Array<{ defect: unknown; reason: AutomationStudioDroppedDefectReason }>;
};

type RowPreviewEntry = { index?: number; label: string; markers?: Record<string, string> };

const fold = AutomationStudioRequestRowHandle.fold;

function cleanRowText(text: string): string {
  return AutomationStudioRequestRowId.unsaid(text).replace(/^["“'‘]+|["”'’]+$/gu, "").trim();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function primitiveStrings(row: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const value of Object.values(row)) {
    if (typeof value === "string" && value.trim()) out.push(value.trim());
    else if (typeof value === "number" || typeof value === "boolean") out.push(String(value));
  }
  return out;
}

function labelMatches(candidate: string, rowText: string): boolean {
  const normCandidate = fold(cleanRowText(candidate));
  const normRow = fold(cleanRowText(rowText));
  if (!normCandidate || !normRow) return false;
  if (normCandidate === normRow) return true;
  if (normRow.startsWith(normCandidate)) {
    const tail = normRow.slice(normCandidate.length).trim();
    if (tail.length > 0 && (/^[([,:;\-—]|^(?:at|with|by)\b/u.test(tail))) return true;
  }
  return false;
}

/** Matches a defect's row/value citation against stored answer contexts and explicit `processing.keptRows`. */
export function automationStudioResultMatchKeptRow(
  rowText: string,
  colText: string,
  valText: string,
  contexts: readonly CitedStoredRowContext[],
  explicitKeptRows: readonly JsonObject[] = []
): { contexts: CitedStoredRowContext[]; keptObjects: Record<string, unknown>[] } {
  const cleaned = cleanRowText(rowText);
  const normRow = fold(cleaned);
  const matchedContexts: CitedStoredRowContext[] = [];
  const pushContext = (ctx: CitedStoredRowContext) => {
    if (!matchedContexts.includes(ctx)) matchedContexts.push(ctx);
  };

  if (normRow) {
    for (const ctx of contexts) {
      if (fold(ctx.row.label) === normRow) pushContext(ctx);
    }
    if (!matchedContexts.length) {
      const readHandle = AutomationStudioRequestRowHandle.read(normRow);
      if (readHandle) {
        const sharing = contexts.filter((ctx) => fold(ctx.row.label) === fold(readHandle.label));
        const atRank = sharing.length > 1 ? sharing[readHandle.rank - 1] : undefined;
        if (atRank) pushContext(atRank);
      }
    }
    if (!matchedContexts.length) {
      for (const ctx of contexts) {
        const labelFold = fold(ctx.row.label);
        if (!labelFold || !normRow.startsWith(labelFold)) continue;
        const tail = normRow.slice(labelFold.length).trim();
        if (tail.length > 0 && !/^[([,:;\-—]|^(?:at|with|by)\b/u.test(tail)) continue;
        if (automationStudioRequestRowValuesAgree(cleaned, Object.values(ctx.row.cells))) pushContext(ctx);
      }
    }
    // Check non-label cell values and explicit keptRow values (e.g. Auction rows whose primary label isn't column 0).
    if (!matchedContexts.length) {
      for (const ctx of contexts) {
        const values = [
          ...Object.values(ctx.row.cells),
          ...primitiveStrings(ctx.rawRow as Record<string, unknown>),
          ...(ctx.keptRow ? primitiveStrings(ctx.keptRow) : [])
        ];
        if (values.some((value) => fold(value) === normRow)) pushContext(ctx);
      }
    }
  }

  const cleanedVal = cleanRowText(valText);
  const normVal = fold(cleanedVal);
  if (!matchedContexts.length && normVal.length >= 6) {
    for (const ctx of contexts) {
      if (fold(ctx.row.label) === normVal) {
        if (!cleaned || automationStudioRequestRowValuesAgree(cleaned, Object.values(ctx.row.cells))) pushContext(ctx);
      } else if (colText) {
        if (
          automationStudioResultResolveCitationColumnMatch(ctx, colText, cleanedVal) === "matched"
          && (!cleaned || automationStudioRequestRowValuesAgree(cleaned, Object.values(ctx.row.cells)))
        ) {
          pushContext(ctx);
        }
      }
    }
  }

  const keptObjects: Record<string, unknown>[] = [];
  for (const ctx of matchedContexts) {
    keptObjects.push(ctx.keptRow ?? (ctx.rawRow as Record<string, unknown>));
  }
  if (normRow) {
    for (const kept of explicitKeptRows) {
      if (keptObjects.includes(kept)) continue;
      if (primitiveStrings(kept).some((value) => fold(cleanRowText(value)) === normRow || (value.trim().length >= 4 && labelMatches(value, cleaned)))) keptObjects.push(kept);
    }
  }
  return { contexts: matchedContexts, keptObjects };
}

function collectAbsentWhereFields(where: unknown, out: Set<string>, seen: Set<unknown> = new Set()): void {
  if (!where || typeof where !== "object" || seen.has(where)) return;
  seen.add(where);
  if (Array.isArray(where)) {
    for (const entry of where) collectAbsentWhereFields(entry, out, seen);
    return;
  }
  const record = where as Record<string, unknown>;
  if (typeof record.field === "string" && record.field.trim() && (record.absent === true || record.is === "absent")) {
    out.add(record.field.trim());
  }
  for (const key of ["all", "and", "conditions", "clauses", "rules"]) {
    if (record[key] !== undefined) collectAbsentWhereFields(record[key], out, seen);
  }
}

function processingObject(summary: AutomationStudioDefectVerificationSummary | undefined): Record<string, unknown> | undefined {
  const evidence = summary?.resultEvidence;
  return isPlainObject(evidence) && isPlainObject(evidence.processing) ? evidence.processing : undefined;
}

function collectAbsentFields(summary: AutomationStudioDefectVerificationSummary | undefined): string[] {
  const processing = processingObject(summary);
  if (!processing) return [];
  const fields = new Set<string>();
  collectAbsentWhereFields(processing.where, fields);
  if (isPlainObject(processing.declared)) collectAbsentWhereFields(processing.declared.where, fields);
  return [...fields];
}

function collectPagePreviews(summary: AutomationStudioDefectVerificationSummary | undefined): RowPreviewEntry[] {
  const evidence = summary?.resultEvidence;
  const pages = isPlainObject(evidence) && Array.isArray(evidence.pages) ? evidence.pages : [];
  const previews: RowPreviewEntry[] = [];
  for (const page of pages) {
    if (!isPlainObject(page) || page.superseded === true || !Array.isArray(page.rowPreviews)) continue;
    for (const item of page.rowPreviews) {
      if (!isPlainObject(item) || typeof item.label !== "string" || !item.label.trim()) continue;
      const markers: Record<string, string> = {};
      if (isPlainObject(item.markers)) {
        for (const [key, value] of Object.entries(item.markers)) {
          if (typeof value === "string" && value.trim()) markers[key] = value.trim();
        }
      }
      previews.push({
        ...(typeof item.index === "number" ? { index: item.index } : {}),
        label: item.label.trim(),
        ...(Object.keys(markers).length ? { markers } : {})
      });
    }
  }
  return previews;
}

function fieldTokens(field: string): string[] {
  return field
    .replace(/^(?:div|span|p|a|el|txt|lbl|badge|col)[_-]+/iu, "")
    .split(/[_-]+/u)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length >= 3);
}

function hasFieldValue(obj: Record<string, unknown>, field: string): boolean {
  const val = obj[field];
  if (typeof val === "string") return val.trim().length > 0;
  return val !== undefined && val !== null && val !== false;
}

function verifiedAbsentWhereExclusion(
  defect: Record<string, unknown>,
  rowText: string,
  keptObjects: readonly Record<string, unknown>[],
  absentFields: readonly string[],
  previews: readonly RowPreviewEntry[]
): boolean {
  if (!absentFields.length || !keptObjects.length || !previews.length) return false;
  const matchingPreviews = previews.filter((preview) => labelMatches(preview.label, rowText) || labelMatches(rowText, preview.label));
  if (!matchingPreviews.length) return false;
  const defectText = [defect.column, defect.value, defect.requestWords, defect.row]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
  const columnText = typeof defect.column === "string" ? defect.column.trim().toLowerCase() : "";

  for (const field of absentFields) {
    // If any matched kept row actually kept a value in the excluded field, the exclusion genuinely missed it.
    if (keptObjects.some((kept) => hasFieldValue(kept, field))) continue;
    const unmarkedCount = matchingPreviews.filter((preview) => !preview.markers?.[field]).length;
    if (unmarkedCount < keptObjects.length) continue;
    // Collect marker values actually observed for this field on any page preview (e.g. "Sponsored").
    const seenMarkers = new Set<string>();
    for (const preview of previews) {
      const markerVal = preview.markers?.[field];
      if (markerVal) seenMarkers.add(markerVal.toLowerCase());
    }
    const tokens = [field.toLowerCase(), ...fieldTokens(field), ...seenMarkers];
    const mentionsFieldOrMarker = columnText === field.toLowerCase()
      || tokens.some((token) => defectText.includes(token))
      || /\b(?:where|absent|exclud\w*|omitt\w*|unfiltered|marker)\b/iu.test(defectText);
    if (mentionsFieldOrMarker) return true;
  }
  return false;
}

/**
 * Mechanically verifies each defect reported by the verification model against stored
 * `keptRows`, answer `recordSets`, declared `processing.where` absent exclusions, and page
 * `rowPreviews`, dropping hallucinated defects so clean kept results are never rejected falsely.
 */
export function automationStudioResultVerifyDiagnosisDefects(
  diagnosis: Pick<AutomationStudioLlmDiagnosisFields, "defects"> | undefined,
  summary?: AutomationStudioDefectVerificationSummary
): AutomationStudioVerifiedDefectsResult {
  const raw = Array.isArray(diagnosis?.defects) ? diagnosis.defects : [];
  if (!raw.length || !summary) return { defects: [...raw], dropped: [] };

  const processing = processingObject(summary);
  const explicitKeptRows = Array.isArray(processing?.keptRows) ? (processing.keptRows.filter(isPlainObject) as JsonObject[]) : undefined;
  const working = automationStudioResultReadWorkingSets(summary);
  const answerSets = summary.recordSets.filter((set) => !working.has(set.datasetId));
  const cited = automationStudioResultCitedSummaryContext(summary);
  const hasCompleteKeptRows = explicitKeptRows !== undefined
    || (answerSets.length > 0 && cited.complete)
    || (answerSets.length === 0 && summary.totalRecordCount === 0);
  const absentFields = collectAbsentFields(summary);
  const previews = collectPagePreviews(summary);

  const defects: unknown[] = [];
  const dropped: Array<{ defect: unknown; reason: AutomationStudioDroppedDefectReason }> = [];

  for (const defect of raw) {
    if (!isPlainObject(defect)) {
      defects.push(defect);
      continue;
    }
    const kind = defect.kind;
    const rowText = typeof defect.row === "string" ? cleanRowText(defect.row) : "";
    const colText = typeof defect.column === "string" ? defect.column.trim() : "";
    const valText = typeof defect.value === "string" ? defect.value : "";
    const matched = automationStudioResultMatchKeptRow(rowText, colText, valText, cited.contexts, explicitKeptRows ?? []);
    const rowExists = matched.keptObjects.length > 0;

    if ((kind === "kept_not_asked" || kind === "wrong_value") && hasCompleteKeptRows && rowText && !rowExists) {
      dropped.push({ defect, reason: "not_in_kept_rows" });
      continue;
    }

    if (kind === "asked_missing" && rowText && rowExists) {
      const valueDiffersFromRow = valText.trim().length > 0 && fold(cleanRowText(valText)) !== fold(rowText);
      const confirmed = colText && valueDiffersFromRow
        ? matched.contexts.some((ctx) => automationStudioResultResolveCitationColumnMatch(ctx, colText, valText) === "matched")
          || matched.keptObjects.some((kept) => {
            const cell = kept[colText];
            return cell !== undefined && fold(String(cell as JsonValue)) === fold(cleanRowText(valText));
          })
        : true;
      if (confirmed) {
        dropped.push({ defect, reason: "asked_missing_already_kept" });
        continue;
      }
    }

    if (
      (kind === "kept_not_asked" || kind === "wrong_value" || kind === "other")
      && rowText
      && rowExists
      && verifiedAbsentWhereExclusion(defect, rowText, matched.keptObjects, absentFields, previews)
    ) {
      dropped.push({ defect, reason: "where_absent_verified" });
      continue;
    }

    defects.push(defect);
  }

  return { defects, dropped };
}
