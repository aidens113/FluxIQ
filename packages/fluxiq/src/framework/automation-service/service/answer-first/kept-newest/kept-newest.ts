/**
 * The newest `most` ended entries and every one that can still be gone on with, oldest first (t1131 finding 16), as the
 * FluxNode runs a project lists are kept (`../../fluxnode/run-store/kept-runs.ts`). One that `goesOn` is not counted.
 */
export function automationStudioAnswerFirstKeptNewest<T>(entries: readonly T[], most: number, goesOn: (entry: T) => boolean): T[] {
  const open = new Set(entries.filter(goesOn));
  let surplus = entries.length - open.size - most;
  return entries.filter((entry) => {
    if (surplus <= 0 || open.has(entry)) return true;
    surplus -= 1;
    return false;
  });
}
