// The registered key nearest to a mistyped one, for "Did you mean retries?".

/** The closest of `keys` to `path` by edit distance, ignoring case, when it is near enough to be a typo; otherwise `undefined`. */
export function nearestSettingKey(path: string, keys: Iterable<string>): string | undefined {
  const wanted = path.toLowerCase();
  let best: { key: string; distance: number } | undefined;
  for (const key of keys) {
    const distance = editDistance(wanted, key.toLowerCase());
    if (best === undefined || distance < best.distance) best = { key, distance };
  }
  if (best === undefined) return undefined;
  return best.distance <= Math.max(2, Math.floor(wanted.length / 4)) ? best.key : undefined;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min((previous[j] as number) + 1, (current[j - 1] as number) + 1, (previous[j - 1] as number) + cost);
    }
    previous = current;
  }
  return previous[b.length] as number;
}
