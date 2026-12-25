/** Deterministic seeded PRNG (Mulberry32) used exclusively by the procedural benchmark generator. */
export type SeededRandom = {
  readonly next: () => number;
  readonly int: (low: number, high: number) => number;
  readonly pick: <T>(items: readonly T[]) => T;
  readonly shuffle: <T>(items: readonly T[]) => T[];
  readonly token: (prefix: string) => string;
};

/** Creates a deterministic PRNG seeded with an unsigned 32-bit integer derived from `seed`. */
export function createSeededRandom(seed: number): SeededRandom {
  let state = (seed | 0) ^ 0x9e3779b9;
  let counter = 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (low: number, high: number): number => {
    if (high <= low) return low;
    return low + Math.floor(next() * (high - low + 1));
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error("randomized.prng.empty_pick");
    }
    const idx = Math.floor(next() * items.length);
    return items[idx]!;
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    return copy;
  };

  const token = (prefix: string): string => {
    counter += 1;
    const hex = Math.floor(next() * 0xffffff)
      .toString(16)
      .padStart(6, "0");
    return `${prefix}_${String(counter)}_${hex}`;
  };

  return { next, int, pick, shuffle, token };
}
