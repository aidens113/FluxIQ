/** Share of the pairs a saved side asks for (normalized, each with a value) that a candidate holds with the same normalized value. */
export function environmentNodePairsShare(asked: ReadonlyArray<readonly [string, string]>, held: ReadonlyMap<string, string>): number {
  if (!asked.length) return 0;
  return asked.filter(([key, value]) => held.get(key) === value).length / asked.length;
}
