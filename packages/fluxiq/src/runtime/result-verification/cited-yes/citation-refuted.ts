import type { AutomationStudioLlmVerificationChecked } from "../../llm/index.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_LEFT_OUT_SAID_TOKENS, modelViewFirst, modelViewText } from "../../model-presentation/index.ts";
import { AutomationStudioRequestRowHandle, AutomationStudioRequestRowId } from "../request-rows/index.ts";
import { automationStudioResultResolveCitationColumnMatch } from "./column-aliases.ts";
import type { CitedStoredRowContext } from "./summary-context.ts";

/** A cell as the located defects compare one: lower case, each run of spaces one, no closing stop (`../located-defects/row-cells.ts`). */
const fold = AutomationStudioRequestRowHandle.fold;

/** A column name as columns are compared: letters and digits only, lower case. */
function bare(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** A judge's words whole while they fit their part of the model-view allowance, which the `parts` quoted in one sentence share; past it their leading part, and how much is left out. */
function said(text: string, parts: number): string {
  const within = modelViewText(text, (MODEL_VIEW_ALLOWANCE_TOKENS / parts) - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  return within.leftOutTokens ? `${within.text.trimEnd()}... (an estimated ${within.leftOutTokens} more tokens left out)` : text;
}

/** The handles a judge may cite, each whole, since a handle said in part is none: every one while they fit half of the allowance, and how many more there are. */
function handlesSaid(handles: readonly string[]): string {
  const { shown, leftOut } = modelViewFirst(handles.map((handle) => `"${handle}"`), (MODEL_VIEW_ALLOWANCE_TOKENS / 2) - MODEL_VIEW_LEFT_OUT_SAID_TOKENS);
  return `${shown.join(", ")}${leftOut ? `${shown.length ? ", and " : ""}${leftOut} more not listed here` : ""}`;
}

/** A cited row that is a whole positive number, written "3", "row 3" or "#3", is that stored row by position; none where it is not one or no row sits there. */
function positioned<T>(text: string, rows: readonly T[]): T[] {
  const match = /^(?:row\s*|#\s*)?(\d+)$/u.exec(text);
  const place = match ? Number(match[1]) : 0;
  const row = Number.isSafeInteger(place) && place >= 1 ? rows[place - 1] : undefined;
  return row === undefined ? [] : [row];
}

/** A cited row that is a handle (`../request-rows/row/handle.ts`) of a label two or more stored rows share is that row, by its rank among them; none where it is not one. */
function handled<T extends { label: string }>(text: string, rows: readonly T[]): T[] {
  const read = AutomationStudioRequestRowHandle.read(text);
  const sharing = read ? rows.filter((row) => fold(row.label) === fold(read.label)) : [];
  const row = read && sharing.length > 1 ? sharing[read.rank - 1] : undefined;
  return row === undefined ? [] : [row];
}

/**
 * The handles of the rows sharing a label that a cited row starts with, said so a judge can cite them: a judge that has only the
 * label to tell such rows apart by qualifies it ("label (ends ...)"). Nothing where the cited row starts with no shared label.
 */
function handlesStartingThe(text: string, rows: ReadonlyArray<{ label: string }>): string[] {
  const start = fold(text);
  const handles = AutomationStudioRequestRowHandle.of(rows.map((row) => row.label));
  return rows.flatMap((row, at) => handles[at] !== undefined && fold(row.label).length > 0 && start.startsWith(fold(row.label)) ? [handles[at]!] : []);
}

/** Whether `text` matches a non-numeric phrase cleanly at Unicode letter/digit boundaries strictly inside `container`. */
function containsCleanPhrase(container: string, phrase: string): boolean {
  if (phrase.length < 6 || /^[\d.,\s%$£€+-]+$/u.test(phrase) || container.length <= phrase.length) return false;
  let from = 0;
  while (from <= container.length - phrase.length) {
    const idx = container.indexOf(phrase, from);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || /[^\p{L}\p{N}]/u.test(container[idx - 1]!);
    const afterIdx = idx + phrase.length;
    const afterOk = afterIdx === container.length || /[^\p{L}\p{N}]/u.test(container[afterIdx]!);
    if (beforeOk && afterOk) return true;
    from = idx + 1;
  }
  return false;
}

/** Match a clean substring row label unambiguously when no exact label, handle, shared-handle prefix, or position matches. */
function byCleanSubstring<T extends { label: string }>(text: string, rows: readonly T[]): T[] {
  const matched = rows.filter((row) => containsCleanPhrase(fold(row.label), text));
  if (!matched.length) return [];
  const distinctLabels = new Set(matched.map((row) => fold(row.label)));
  return distinctLabels.size === 1 ? matched : [];
}

/**
 * Core's sentence for one cited cell it cannot find among the stored rows
 * (`./index.ts`), or nothing where it finds it: a stored row by its label (or
 * the id Core gave it, its handle where rows share a label, its position among the stored rows, or an unambiguous clean substring of its label where none of those apply), holding the column, holding that value under the
 * comparison the located defects use. Never the stored cell itself.
 */
export function automationStudioResultCitationRefuted(
  cited: AutomationStudioLlmVerificationChecked,
  rows: ReadonlyArray<{ label: string; cells: Readonly<Record<string, string>> }>,
  contexts?: readonly CitedStoredRowContext[]
): string | undefined {
  const text = fold(AutomationStudioRequestRowId.unsaid(cited.row).replace(/^["“'‘]+|["”'’]+$/gu, ""));
  const candidates = rows.map((row, index) => ({ label: row.label, cells: row.cells, ctx: contexts?.[index] }));
  const byLabel = candidates.filter((entry) => fold(entry.label) === text);
  // A label always wins; only a cited row no label names may be a handle (rank among the rows sharing a label), then a position, then an unambiguous substring.
  const byHandle = byLabel.length ? [] : handled(text, candidates);
  const byPos = byLabel.length || byHandle.length ? [] : positioned(text, candidates);
  const handles = byLabel.length || byHandle.length || byPos.length ? [] : handlesStartingThe(text, rows);
  const bySub = byLabel.length || byHandle.length || byPos.length || handles.length > 0 ? [] : byCleanSubstring(text, candidates);
  const named = byLabel.length ? byLabel : byHandle.length ? byHandle : byPos.length ? byPos : bySub;
  if (!named.length) {
    const hint = handles.length ? ` Rows that share a label are cited by that label and their rank among them (${handlesSaid(handles)}), or by the label as written.` : "";
    return `The cited row "${said(cited.row, 2)}" is no row the result holds.${hint}`;
  }
  if (named.some((entry) => entry.ctx !== undefined)) {
    let anyColumn = false;
    for (const entry of named) {
      if (!entry.ctx) continue;
      const verdict = automationStudioResultResolveCitationColumnMatch(entry.ctx, cited.column, cited.value);
      if (verdict === "matched") return undefined;
      if (verdict === "wrong_value") anyColumn = true;
    }
    if (!anyColumn) return `The result stores no column "${said(cited.column, 2)}" for the cited row "${said(cited.row, 2)}".`;
    return `The result's cell "${said(cited.column, 3)}" of the cited row "${said(cited.row, 3)}" does not hold the value cited, "${said(cited.value, 3)}".`;
  }
  const column = bare(cited.column);
  const held = named.filter((row) => Object.keys(row.cells).some((key) => bare(key) === column));
  if (!held.length) return `The result stores no column "${said(cited.column, 2)}" for the cited row "${said(cited.row, 2)}".`;
  const value = fold(cited.value);
  const holds = held.some((row) => Object.entries(row.cells).some(([key, cell]) => {
    if (bare(key) !== column) return false;
    const cellFold = fold(cell);
    return cellFold === value || ((value.includes(" ") || value.length >= 10) && containsCleanPhrase(cellFold, value));
  }));
  return holds ? undefined : `The result's cell "${said(cited.column, 3)}" of the cited row "${said(cited.row, 3)}" does not hold the value cited, "${said(cited.value, 3)}".`;
}
