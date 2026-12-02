// Whether a result check's verdict, as a run records it, is a real "no". The writers of that record went with
// `runRuntimeSession`, the only run that verified its result (t1114 B8b); a refuted part's trial still reads a
// recorded verdict through this (`framework/automation-service/service/project-parts/repair/refuted-trial.ts`).

/**
 * Whether a verdict, as it is recorded on a run (`resultVerification`) or reached in memory, is a
 * real "no": the result was judged and does not answer, by the model or by Core's own arithmetic.
 * A judge that could not be reached, gave no verdict, could not tell, or was not settled between two
 * checks has said nothing, and counts for nothing against what the run ran.
 */
export function automationStudioRecordedVerdictIsNo(recorded: unknown): boolean {
  const verdict = recorded as { performed?: unknown; verdict?: unknown; basis?: unknown } | null | undefined;
  return verdict?.performed === true && verdict.verdict === "does_not_answer" && (verdict.basis === "model" || verdict.basis === "core_observation");
}
