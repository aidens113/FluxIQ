// A run's gaps up to where its recording stopped covering it (t1142). A client may leave and come
// back while it is recorded, and the recording may hold nothing of what it showed when the next
// command went to it (`client_view_not_recorded`). What a run does from there was never tried
// against the recording, so its later gaps are what that one led to and show nothing of the Flow.

type Gap = { readonly reason: string };

/** `covered`: the gaps on what the recording covers. `uncovered`: the gap where it stopped covering the run, when it did. */
export function automationStudioStateTrialCoveredGaps<G extends Gap>(gaps: readonly G[]): { covered: readonly G[]; uncovered: G | undefined } {
  const at = gaps.findIndex((gap) => gap.reason === "client_view_not_recorded");
  return at < 0 ? { covered: gaps, uncovered: undefined } : { covered: gaps.slice(0, at), uncovered: gaps[at] };
}
