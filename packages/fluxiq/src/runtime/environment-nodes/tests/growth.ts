/**
 * How many times longer one piece of work on `large` takes than as many pieces on
 * `small` as hold the same amount: about one where the time is in step with the
 * size, and about `large / small` where it grows with its square. Each side is the
 * fastest of seven, taken in turns, so a busy moment falls on neither.
 */
export function environmentWorkGrowth(prepare: (size: number) => () => unknown, small: number, large: number): number {
  const timeOf = (size: number): number => {
    const pieces = Array.from({ length: Math.round(large / size) }, () => prepare(size));
    const from = performance.now();
    for (const piece of pieces) piece();
    return performance.now() - from;
  };
  let whole = Infinity;
  let parts = Infinity;
  for (let round = 0; round < 7; round += 1) {
    parts = Math.min(parts, timeOf(small));
    whole = Math.min(whole, timeOf(large));
  }
  return whole / parts;
}
