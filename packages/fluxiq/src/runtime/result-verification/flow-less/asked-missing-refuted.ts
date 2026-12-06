import type { AutomationStudioLlmDiagnosisFields } from "../../llm/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_LEFT_OUT_SAID_TOKENS, modelViewText } from "../../model-presentation/index.ts";
import {
  automationStudioResultCitedSummaryContext,
  automationStudioResultResolveCitationColumnMatch,
  type CitedStoredRowContext,
  type CitedSummaryInput
} from "../cited-yes/index.ts";
import { AutomationStudioRequestRowHandle, AutomationStudioRequestRowId, automationStudioRequestRowValuesAgree } from "../request-rows/index.ts";

const fold = AutomationStudioRequestRowHandle.fold;

function said(text: string, parts: number): string {
  const within = modelViewText(text, (MODEL_VIEW_ALLOWANCE_TOKENS / parts) - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  return within.leftOutTokens ? `${within.text.trimEnd()}... (an estimated ${within.leftOutTokens} more tokens left out)` : text;
}

function cleanRowText(text: string): string {
  return AutomationStudioRequestRowId.unsaid(text).replace(/^["“'‘]+|["”'’]+$/gu, "").trim();
}

function matchRows(
  rowText: string,
  colText: string,
  valText: string,
  contexts: readonly CitedStoredRowContext[]
): CitedStoredRowContext[] {
  const cleaned = cleanRowText(rowText);
  const normRow = fold(cleaned);
  const direct = normRow ? contexts.filter((ctx) => fold(ctx.row.label) === normRow) : [];
  if (direct.length) return direct;

  const readHandle = normRow ? AutomationStudioRequestRowHandle.read(normRow) : undefined;
  if (readHandle) {
    const sharing = contexts.filter((ctx) => fold(ctx.row.label) === fold(readHandle.label));
    const atRank = sharing.length > 1 ? sharing[readHandle.rank - 1] : undefined;
    if (atRank) return [atRank];
  }

  if (normRow) {
    const qualified = contexts.filter((ctx) => {
      const labelFold = fold(ctx.row.label);
      if (!labelFold || !normRow.startsWith(labelFold)) return false;
      const tail = normRow.slice(labelFold.length).trim();
      if (tail.length > 0 && !/^[([,:;\-—]|^(?:at|with|by)\b/u.test(tail)) return false;
      return automationStudioRequestRowValuesAgree(cleaned, Object.values(ctx.row.cells));
    });
    if (qualified.length) return qualified;
  }

  const cleanedVal = cleanRowText(valText);
  const normVal = fold(cleanedVal);
  if (normVal.length >= 6) {
    const byValue = contexts.filter((ctx) => {
      if (fold(ctx.row.label) === normVal) {
        return !cleaned || automationStudioRequestRowValuesAgree(cleaned, Object.values(ctx.row.cells));
      }
      if (colText) {
        return automationStudioResultResolveCitationColumnMatch(ctx, colText, cleanedVal) === "matched"
          && (!cleaned || automationStudioRequestRowValuesAgree(cleaned, Object.values(ctx.row.cells)));
      }
      return false;
    });
    if (byValue.length) return byValue;
  }

  return [];
}

/**
 * Cross-checks `asked_missing` defects against `recordSets` answer rows so a check
 * that claims rows are missing when those exact rows are already held in `recordSets`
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
  if (!contexts.length) {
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
    const matched = matchRows(rowText, colText, valText, contexts);
    const valueDiffersFromRow = valText.trim().length > 0 && fold(cleanRowText(valText)) !== fold(cleanRowText(rowText));
    const confirmed = colText && valueDiffersFromRow
      ? matched.some((ctx) => automationStudioResultResolveCitationColumnMatch(ctx, colText, valText) === "matched")
      : matched.length > 0;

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
