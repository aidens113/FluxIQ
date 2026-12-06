import type { AutomationStudioLlmDiagnosisFields } from "../../llm/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_LEFT_OUT_SAID_TOKENS, modelViewText } from "../../model-presentation/index.ts";
import {
  automationStudioResultCitedSummaryContext,
  automationStudioResultResolveCitationColumnMatch,
  type CitedSummaryInput
} from "../cited-yes/index.ts";
import { AutomationStudioRequestRowHandle, AutomationStudioRequestRowId } from "../request-rows/index.ts";
import { automationStudioResultMatchKeptRow } from "../verdict/index.ts";

const fold = AutomationStudioRequestRowHandle.fold;

function said(text: string, parts: number): string {
  const within = modelViewText(text, (MODEL_VIEW_ALLOWANCE_TOKENS / parts) - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  return within.leftOutTokens ? `${within.text.trimEnd()}... (an estimated ${within.leftOutTokens} more tokens left out)` : text;
}

function cleanRowText(text: string): string {
  return AutomationStudioRequestRowId.unsaid(text).replace(/^["“'‘]+|["”'’]+$/gu, "").trim();
}

function explicitKeptRowsOf(summary: CitedSummaryInput): Record<string, unknown>[] {
  const processing = summary.resultEvidence && typeof summary.resultEvidence === "object" && !Array.isArray(summary.resultEvidence)
    ? (summary.resultEvidence as Record<string, unknown>).processing
    : undefined;
  const raw = processing && typeof processing === "object" && !Array.isArray(processing)
    ? (processing as Record<string, unknown>).keptRows
    : undefined;
  return Array.isArray(raw) ? raw.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null && !Array.isArray(row)) : [];
}

/**
 * Cross-checks `asked_missing` defects against `recordSets` answer rows and `processing.keptRows` so a check
 * that claims rows are missing when those exact rows are already held in the kept result
 * can be refuted and re-verified instead of falsely failing a complete result.
 */
export function automationStudioFlowLessAskedMissingRefuted(
  summary: CitedSummaryInput,
  diagnosis: AutomationStudioLlmDiagnosisFields | undefined
): {
  refuted: string[];
  remainingDefects: unknown[];
  allDefectsRefuted: boolean;
} {
  const defects = Array.isArray(diagnosis?.defects) ? diagnosis.defects : [];
  if (diagnosis?.answersRequest !== "no" || !defects.length) {
    return { refuted: [], remainingDefects: [...defects], allDefectsRefuted: false };
  }
  const { contexts } = automationStudioResultCitedSummaryContext(summary);
  const explicitKeptRows = explicitKeptRowsOf(summary);
  if (!contexts.length && !explicitKeptRows.length) {
    return { refuted: [], remainingDefects: [...defects], allDefectsRefuted: false };
  }
  const refuted: string[] = [];
  const remainingDefects: unknown[] = [];
  let sawAskedMissing = false;

  for (const defect of defects) {
    if (typeof defect !== "object" || defect === null || Array.isArray(defect) || (defect as { kind?: unknown }).kind !== "asked_missing") {
      remainingDefects.push(defect);
      continue;
    }
    sawAskedMissing = true;
    const entry = defect as { row?: unknown; column?: unknown; value?: unknown };
    const rowText = typeof entry.row === "string" ? entry.row : "";
    const colText = typeof entry.column === "string" ? entry.column.trim() : "";
    const valText = typeof entry.value === "string" ? entry.value : "";
    const matched = automationStudioResultMatchKeptRow(rowText, colText, valText, contexts, explicitKeptRows as import("../../../core/index.ts").JsonObject[]);
    const valueDiffersFromRow = valText.trim().length > 0 && fold(cleanRowText(valText)) !== fold(cleanRowText(rowText));
    const confirmed = colText && valueDiffersFromRow
      ? matched.contexts.some((ctx) => automationStudioResultResolveCitationColumnMatch(ctx, colText, valText) === "matched")
        || matched.keptObjects.some((kept) => {
          const cell = kept[colText];
          return cell !== undefined && fold(String(cell)) === fold(cleanRowText(valText));
        })
      : matched.keptObjects.length > 0;

    if (confirmed) {
      const display = rowText.trim() || valText.trim();
      refuted.push(`The row "${said(display, 2)}" cited as asked_missing is already present in the stored result rows.`);
    } else {
      remainingDefects.push(defect);
    }
  }

  return {
    refuted,
    remainingDefects,
    allDefectsRefuted: sawAskedMissing && refuted.length > 0 && remainingDefects.length === 0
  };
}
