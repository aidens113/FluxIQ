// A run's gaps up to where its recording stopped covering it (t1142). Two gaps end coverage:
// - `client_view_not_recorded`: the client left and came back while it was recorded, and the
//   recording holds nothing of what it showed when the next command went to it;
// - `act_answer_lost`: a recorded act's answer was lost, so the recording does not hold whether
//   it landed or did nothing.
// What a run does from there was never tried against a known state of the recording, so its
// later gaps are what that one led to and show nothing of the Flow.

const STOPPED_COVERAGE_REASONS = new Set<string>(["client_view_not_recorded", "act_answer_lost"]);

type Gap = { readonly reason: string };

/** `covered`: the gaps on what the recording covers. `uncovered`: the gap where it stopped covering the run, when it did. */
export function automationStudioStateTrialCoveredGaps<G extends Gap>(gaps: readonly G[]): { covered: readonly G[]; uncovered: G | undefined } {
  const at = gaps.findIndex((gap) => STOPPED_COVERAGE_REASONS.has(gap.reason));
  return at < 0 ? { covered: gaps, uncovered: undefined } : { covered: gaps.slice(0, at), uncovered: gaps[at] };
}
