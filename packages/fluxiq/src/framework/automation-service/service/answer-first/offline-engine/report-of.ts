import type { AutomationStudioAnswerFirstOfflineRecordingResult, AutomationStudioAnswerFirstOfflineReport } from "./contracts.ts";

/** The report over its recordings' answers: the counts, the slot's verdict and its flags. */
export function automationStudioAnswerFirstOfflineReportOf(recordings: AutomationStudioAnswerFirstOfflineRecordingResult[], providerCalls: number): AutomationStudioAnswerFirstOfflineReport {
  const count = (status: AutomationStudioAnswerFirstOfflineRecordingResult["status"]) => recordings.filter((each) => each.status === status).length;
  const passed = count("passed");
  const failed = count("failed");
  const flagged = new Set(recordings.flatMap((each) => each.steps.filter((step) => step.status === "failed").map((step) => step.step)));
  // One that holds only part of its run says nothing of the Flow, so it neither makes the verdict nor spoils it.
  const whole = recordings.filter((each) => !each.part).length;
  const verdict = failed > 0 ? "failed" : whole > 0 && passed === whole ? "passed" : "inconclusive";
  return { recordings, passed, failed, notCovered: count("not_covered"), notRun: count("not_run"), verdict, flags: Math.max(flagged.size, failed > 0 && flagged.size === 0 ? 1 : 0), providerCalls };
}
