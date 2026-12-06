// A draft read step read a page: the operations table's first row, and its carried pages.
//
// Whatever ran the step (by hand with `add`, a rerun, a run's pass, a saved run's record batch) the page is set at its
// place in the step's version the read was made under: a read under another version than the step holds opens that
// version first (`./step-set.ts`), and a step the ledger has not met is added, or folded into the step that reads its
// list the same way (D2). The page holds the rows the read kept and nothing else (D3); what it left out rides beside
// them as evidence. A carry-on's page is marked `carried`, and a read of its place in this attempt replaces it.
//
// **A read of a list at an address supersedes another step's page of that list there (t1074).** Bigbox run
// run-mwynbry2-f3c88dc7 (attempt 2): the saved Flow's read step held the cart with a stale quantity, the model read the
// cart again by hand and made that read a step (0076-0078), and the answer held both readings, each line twice (judge
// 0080). Two draft steps reading one list (`listKey`) at one address (`where`, query included, so a page reached by its
// address is another address) read the same rows: the later page stands and the earlier step's page of that address
// leaves the answer. A place the pager named on both sides must agree; a step's own pages follow the place rule above.
import { automationStudioAnswerFirstResultPlacePage } from "./place-order.ts";
import { automationStudioAnswerFirstResultIsRecordSeriesPage } from "./record-series.ts";
import { automationStudioAnswerFirstResultStepHolder, automationStudioAnswerFirstResultWithStep } from "./holder.ts";
import { automationStudioAnswerFirstResultStepSet } from "./step-set.ts";
import type { AutomationStudioAnswerFirstResultLedger, AutomationStudioAnswerFirstResultPage, AutomationStudioAnswerFirstResultRead, AutomationStudioAnswerFirstResultStep, AutomationStudioAnswerFirstResultStepRef } from "./types.ts";
import { automationStudioDatasetCaptureData } from "../../../../../engine/automation/records/source/index.ts";

export function automationStudioAnswerFirstResultPageSet(ledger: AutomationStudioAnswerFirstResultLedger, ref: AutomationStudioAnswerFirstResultStepRef, read: AutomationStudioAnswerFirstResultRead): AutomationStudioAnswerFirstResultLedger {
  const set = automationStudioAnswerFirstResultStepSet(ledger, ref, read.version);
  const step = automationStudioAnswerFirstResultStepHolder(set.ledger, set.holderId)!;
  const page: AutomationStudioAnswerFirstResultPage = {
    source: read.source,
    ...(read.sourceStage === undefined ? {} : { sourceStage: read.sourceStage }),
    ...(read.sourceCapture === undefined ? {} : { sourceCapture: read.sourceCapture }),
    place: read.place,
    spot: read.spot,
    kept: read.kept,
    ...(read.invalidCount === undefined ? {} : { invalidCount: read.invalidCount }),
    leftOut: read.leftOut,
    where: read.where,
    paging: read.paging,
    ...(read.completeCoverage ? { completeCoverage: true } : {}),
    carried: read.carried === true,
    seq: set.ledger.seq,
  };
  const stage = automationStudioDatasetCaptureData.stageOf(read);
  if (stage) {
    page.sourceStage = stage;
    automationStudioDatasetCaptureData.stage(page, stage);
  }
  const firstSlice = page.place === "page=1" || page.place === "offset=0" || page.place === "_pgn=1" || page.place === "pgn=1";
  const basePages = read.resetPriorSlices === true && firstSlice
    ? step.pages.filter((existing) => existing.place === page.place)
    : firstSlice && page.where !== undefined
      ? step.pages.filter((existing) => existing.where === undefined || existing.where === page.where || !sameBasePath(existing.where, page.where!))
      : step.pages;
  const pages = automationStudioAnswerFirstResultPlacePage(basePages, page);
  const placed = automationStudioAnswerFirstResultWithStep(set.ledger, { ...step, pages });
  return { ...superseded(placed, step, page, read.resetPriorSlices), seq: set.ledger.seq + 1 };
}

function sameBasePath(one: string, other: string): boolean {
  const pathOf = (addr: string): string => {
    const q = addr.indexOf("?");
    return q >= 0 ? addr.slice(0, q) : addr;
  };
  return pathOf(one) === pathOf(other);
}

/** The ledger with every other step's page of the same list at the same address (or same `place` for a cross-page record series) left out (header, t1074). */
function superseded(ledger: AutomationStudioAnswerFirstResultLedger, holder: AutomationStudioAnswerFirstResultStep, page: AutomationStudioAnswerFirstResultPage, resetPriorSlices?: boolean): AutomationStudioAnswerFirstResultLedger {
  const listKey = holder.reads.listKey;
  if (listKey === undefined) return ledger;
  const recordSeries = automationStudioAnswerFirstResultIsRecordSeriesPage(listKey, page, holder.reads.fields);
  if (!recordSeries && page.where === undefined) return ledger;
  const firstSlice = page.place === "page=1" || page.place === "offset=0" || page.place === "_pgn=1" || page.place === "pgn=1";
  const dropAllAtScope = resetPriorSlices === true && firstSlice;
  const same = (other: AutomationStudioAnswerFirstResultPage): boolean => recordSeries
    ? other.place !== undefined && other.place === page.place
    : other.where === page.where && (dropAllAtScope || other.place === undefined || page.place === undefined || other.place === page.place);
  return { ...ledger, steps: ledger.steps.map((each) => (each.id === holder.id || each.reads.listKey !== listKey || !each.pages.some(same) ? each : { ...each, pages: each.pages.filter((other) => !same(other)) })) };
}
