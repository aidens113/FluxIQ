// What the model is shown of an engine run (t1114, I-7): every recording and every step while it
// fits the current view's budget, Core's own: the characters one delivery of the view carries
// (`AUTOMATION_STUDIO_LLM_PAGE_BUDGET_CHARS`, or a caller-provided cap;
// `runtime/llm/view-channel/`). Characters, as that budget is, so the cut is the same whichever
// model reads it. Past it, what passed is folded into step numbers first, then what no recording
// covers, and last the steps of recordings with nothing to fix; a failure is always shown whole,
// since it is what the model repairs. Only the view is shortened: the run and its report keep
// every recording and step.

import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_LLM_PAGE_BUDGET_CHARS } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstOfflineRecordingResult, AutomationStudioAnswerFirstOfflineReport, AutomationStudioAnswerFirstOfflineStep } from "./contracts.ts";

type Fold = "none" | "passed" | "covered" | "quiet";
const FOLDS: readonly Fold[] = ["none", "passed", "covered", "quiet"];

/** The report as the model is shown it, within `budgetChars` (header; absent, Core's default). */
export function automationStudioAnswerFirstOfflinePresented(report: AutomationStudioAnswerFirstOfflineReport, budgetChars: number = AUTOMATION_STUDIO_LLM_PAGE_BUDGET_CHARS): JsonObject {
  for (const fold of FOLDS) {
    const view = viewOf(report, fold);
    if (charactersOf(view) <= budgetChars || fold === "quiet") return fold === "none" ? view : { ...view, shortened: `Shown in short to fit the view (${charactersOf(viewOf(report, "none"))} characters in full): failed steps are shown whole.` };
  }
  return viewOf(report, "quiet");
}

function viewOf(report: AutomationStudioAnswerFirstOfflineReport, fold: Fold): JsonObject {
  return {
    engine: "offline",
    verdict: report.verdict,
    passed: report.passed,
    failed: report.failed,
    notCovered: report.notCovered,
    ...(report.notRun ? { notRun: report.notRun } : {}),
    recordings: report.recordings.map((recording) => recordingView(recording, fold))
  };
}

function recordingView(recording: AutomationStudioAnswerFirstOfflineRecordingResult, fold: Fold): JsonObject {
  const head: JsonObject = { recording: recording.recordingId, place: recording.place, route: recording.route, ...(recording.current ? { current: true } : {}), status: recording.status, ...(recording.why ? { why: recording.why } : {}) };
  if (fold === "quiet" && recording.status !== "failed") return { ...head, steps: recording.steps.length };
  const shown = recording.steps.filter((step) => !(folded(step, fold)));
  const passed = recording.steps.filter((step) => step.status === "passed" && folded(step, fold)).map((step) => step.step);
  const uncovered = recording.steps.filter((step) => step.status === "not_covered" && folded(step, fold)).map((step) => step.step);
  return {
    ...head,
    steps: shown.map(stepView),
    ...(passed.length ? { passedSteps: passed } : {}),
    ...(uncovered.length ? { notCoveredSteps: uncovered } : {})
  };
}

function folded(step: AutomationStudioAnswerFirstOfflineStep, fold: Fold): boolean {
  if (step.status === "failed" || fold === "none") return false;
  return step.status === "passed" || fold !== "passed";
}

function stepView(step: AutomationStudioAnswerFirstOfflineStep): JsonObject {
  return {
    step: step.step,
    ...(step.label ? { label: step.label } : {}),
    ...(step.actionId && step.status === "failed" ? { actionId: step.actionId } : {}),
    ...(step.target && step.status === "failed" ? { target: step.target } : {}),
    status: step.status,
    ...(step.status === "failed" && step.code ? { code: step.code } : {}),
    ...(step.why ? { why: step.why } : {}),
    ...(step.rowsOut === undefined ? {} : { rowsOut: step.rowsOut })
  };
}

function charactersOf(view: JsonObject): number {
  return JSON.stringify(view).length;
}
