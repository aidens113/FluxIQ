import { describe, expect, it } from "vitest";
import { ClientGatewayTraceStateDoneActs } from "../done-acts.ts";
import type { ClientGatewayTraceStateEntry } from "../types.ts";

/** A recording's acts by sibling key, and an entry made after the first `before` of them. */
const entryAfter = (siblings: readonly string[], before: number, siblingKey: string) => ({ siblingKey, actsBefore: before, siblingsBefore: siblings.slice(0, before).filter((key) => key === siblingKey).length }) as ClientGatewayTraceStateEntry;

describe("the acts a run has done", () => {
  it.each(["gap", "tolerate"] as const)("are an entry's exactly as the sets of them say, however they were done (%s)", (skipped) => {
    let seed = 3;
    const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
    let same = 0;
    for (let round = 0; round < 3_000; round += 1) {
      const siblings = Array.from({ length: random(7) }, () => `s${random(3)}`);
      const done = siblings.map((_, rank) => rank).filter(() => random(3) > 0).sort(() => random(3) - 1);
      const acts = new ClientGatewayTraceStateDoneActs(skipped);
      for (const rank of done) acts.add(rank, siblings[rank]!);
      for (let before = 0; before <= siblings.length; before += 1) {
        const entry = entryAfter(siblings, before, `s${random(3)}`);
        const matches = (ranks: readonly number[], asked: readonly number[]): boolean => ranks.every((rank) => asked.includes(rank)) && (skipped === "tolerate" || ranks.length === asked.length);
        const all = siblings.map((_, rank) => rank).slice(0, before);
        const others = (ranks: readonly number[]): number[] => ranks.filter((rank) => siblings[rank] !== entry.siblingKey);
        expect(acts.areThoseOf(entry)).toBe(matches(done, all));
        expect(acts.areThoseOfApartFromSiblings(entry)).toBe(matches(others(done), others(all)));
        expect(acts.missingOf(entry)).toBe(all.filter((rank) => !done.includes(rank)).length);
        if (matches(done, all)) same += 1;
      }
    }
    expect(same).toBeGreaterThan(1_000);
  });
});
