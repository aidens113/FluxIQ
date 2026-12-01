import { describe, expect, it } from "vitest";
import { environmentNodeSetOverlap } from "../../../../../target-matching/attribute-comparison/index.ts";
import { TokenPostings } from "../token-postings.ts";

let seed = 5;
function random(): number {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
}
function randomTokens(): Set<string> {
  const vocabulary = Array.from({ length: 2 + Math.floor(random() * 10) }, (_, index) => `t${String(index)}`);
  return new Set(Array.from({ length: Math.floor(random() * 8) }, () => vocabulary[Math.floor(random() * vocabulary.length)] ?? "t0"));
}

describe("TokenPostings", () => {
  for (const threshold of [0.2, 0.35, 0.5, 0.7, 1]) {
    it(`finds every candidate whose overlap reaches ${String(threshold)}`, () => {
      let reached = 0;
      for (let round = 0; round < 400; round += 1) {
        const sets = Array.from({ length: 1 + Math.floor(random() * 30) }, randomTokens);
        const postings = new TokenPostings();
        sets.forEach((tokens, position) => postings.add(position, tokens, tokens.size));
        const given = randomTokens();
        const visited = new Set<number>();
        postings.similar(given, threshold).visit((position) => visited.add(position));
        sets.forEach((tokens, position) => {
          if (environmentNodeSetOverlap(given, tokens) < threshold) return;
          reached += 1;
          expect(visited.has(position)).toBe(true);
        });
      }
      expect(reached).toBeGreaterThan(50);
    });
  }

  it("finds exactly the candidates holding any given token", () => {
    for (let round = 0; round < 200; round += 1) {
      const sets = Array.from({ length: 1 + Math.floor(random() * 30) }, randomTokens);
      const postings = new TokenPostings();
      sets.forEach((tokens, position) => postings.add(position, tokens, tokens.size));
      const given = [...randomTokens()];
      const visited = new Set<number>();
      const hits = postings.any(given);
      hits.visit((position) => visited.add(position));
      const expected = sets.flatMap((tokens, position) => (given.some((token) => tokens.has(token)) ? [position] : []));
      expect([...visited].sort((left, right) => left - right)).toEqual(expected);
      expect(hits.cost).toBeGreaterThanOrEqual(visited.size);
    }
  });
});
