/** The runs a project lists at most, apart from those that can still be gone on with: its newest ones. */
const KEPT = 5_000;

/** The newest `KEPT` runs and every one that can still be gone on with, oldest first (t1131 finding 16). */
export function keptFluxNodeRuns(runIds: readonly string[], goingOn: ReadonlySet<string>, newest: string): string[] {
  let surplus = runIds.filter((runId) => !goingOn.has(runId)).length - KEPT;
  return runIds.filter((runId) => {
    if (surplus <= 0 || runId === newest || goingOn.has(runId)) return true;
    surplus -= 1;
    return false;
  });
}
