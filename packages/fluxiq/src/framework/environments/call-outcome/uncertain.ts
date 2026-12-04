import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/** The failure of a lasting act nothing settled: it may have landed, so it is not made again. `said` is the client's own record, screened, or the attempt's where the client sent none. */
export function environmentUncertainFailure(said: Pick<AutomationStudioFailureRecord, "code" | "expected" | "actual"> | undefined): AutomationStudioFailureRecord {
  const failure: AutomationStudioFailureRecord = { category: "ambiguous_or_unknown", code: said?.code ?? "environment.outcome_uncertain", retryable: false, effect: "ambiguous" };
  if (said?.expected !== undefined) failure.expected = said.expected;
  if (said?.actual !== undefined) failure.actual = said.actual;
  return failure;
}
