// Cross-page multi-column record series: 1-row reads whose `listKey` and distinct `place`s accumulate into one dataset.
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioAnswerFirstResultPage, AutomationStudioAnswerFirstResultStep } from "./types.ts";

const SLICE_PAGER_PLACE = /^(?:page|offset|_?pgn|cursor|start|from)=/u;

/** Whether `page` belongs to a cross-page 1-row multi-column record series rather than a slice-paged table. */
export function automationStudioAnswerFirstResultIsRecordSeriesPage(
  listKey: string | undefined,
  page: Pick<AutomationStudioAnswerFirstResultPage, "place" | "kept">,
  fields: JsonObject
): boolean {
  if (listKey === undefined || page.place === undefined || page.kept.length > 1) return false;
  const multiColumn = Object.keys(fields).length > 1
    || page.kept.some((row) => Object.keys(row).length > 1)
    || (listKey.startsWith("record:") && listKey.includes(","));
  if (!multiColumn) return false;
  return listKey.startsWith("record:") || !SLICE_PAGER_PLACE.test(page.place);
}

/** Whether every captured page of `step` belongs to a cross-page 1-row multi-column record series. */
export function automationStudioAnswerFirstResultIsRecordSeriesStep(step: Pick<AutomationStudioAnswerFirstResultStep, "reads" | "pages">): boolean {
  return step.reads.listKey !== undefined
    && step.pages.length > 0
    && step.pages.every((page) => automationStudioAnswerFirstResultIsRecordSeriesPage(step.reads.listKey, page, step.reads.fields));
}
