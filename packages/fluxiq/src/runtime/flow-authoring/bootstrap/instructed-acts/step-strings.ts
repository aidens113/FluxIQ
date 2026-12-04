// Every string a step's own record holds, read one at a time.
//
// `./choice-evidence.ts` and `./object-binding.ts` look in what a step ran with, was written with and left for the
// person's own words. A record is the step's, of whatever size and depth, so it is read to its end (t1131): a count
// of values judged a choice set past it unset, and a depth judged one written deeper the same. A value already being
// read is not read again, so a record that holds itself ends.

/** Each string of `values`, in order, key names left out; the reader stops when its caller does. */
export function* automationStudioInstructedStepStrings(...values: readonly unknown[]): Generator<string, void, undefined> {
  const seen = new Set<object>();
  const pending: unknown[] = [...values].reverse();
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      yield value;
      continue;
    }
    if (typeof value !== "object" || value === null || seen.has(value)) continue;
    seen.add(value);
    const held: unknown[] = Array.isArray(value) ? value : Object.values(value);
    for (let index = held.length - 1; index >= 0; index -= 1) pending.push(held[index]);
  }
}
