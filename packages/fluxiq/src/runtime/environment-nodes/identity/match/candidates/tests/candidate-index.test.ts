import { describe, expect, it } from "vitest";
import type { EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../rules/index.ts";
import { prepareEnvironmentNodeIdentity, scorePreparedEnvironmentNode, type PreparedEnvironmentNodeIdentity } from "../../../score/index.ts";
import { KIOSK_RULES, kioskNode } from "../../../tests/kiosk-rules.ts";
import { EnvironmentNodeCandidateIndex } from "../candidate-index.ts";
import { preparedIdentityKey } from "../identity-key.ts";

const WORDS = ["pay", "payment", "now", "total", "due", "12", "card", "a", "ad", "basket"];

let seed = 21;
function random(): number {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
}
function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)] as T;
}
/** How likely each attribute is to be present; a sparse round lowers it, so candidates often carry one or two attributes. */
let presence = 1;
function maybe<T>(make: () => T, chance = 0.7): T | undefined {
  return random() < chance * presence ? make() : undefined;
}
function randomText(): string {
  const text = Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(WORDS)).join(" ");
  if (random() < 0.3) return text;
  const start = Math.floor(random() * text.length);
  return text.slice(start, start + 1 + Math.floor(random() * text.length)).trim() || text;
}
function randomAttributes(): EnvironmentNodeAttributeMap {
  const row = Math.floor(random() * 6);
  const offered: Record<string, EnvironmentNodeAttributeMap[string] | undefined> = {
    handle: maybe(() => pick(["h1", "h2", "h3"]), 0.4),
    role: maybe(() => pick(["button", "text"]), 0.9),
    text: maybe(randomText, 0.9),
    value: maybe(() => pick(WORDS), 0.3),
    path: maybe(() => pick([`panel/list/row[${String(row)}]/button`, "panel", "/", `x/${pick(WORDS)}`])),
    area: maybe(() => ({ x: pick([20, 300]), y: row * 40 + Math.floor(random() * 50), width: pick([100, 10, 0]), height: 30 })),
    tags: maybe(() => [pick(["primary", "large", "muted"]), pick(["primary", "small", "x"])]),
    traits: maybe(() => ({ kind: pick(["submit", "reset"]), group: pick(["a", "b", ""]) })),
    count: maybe(() => (random() < 0.5 ? pick([1, 2]) : pick(["1", "two"])))
  };
  return Object.fromEntries(Object.entries(offered).filter(([, value]) => value !== undefined)) as EnvironmentNodeAttributeMap;
}

const withThresholds = (sameNodeAt: number, ambiguousWithin: number): EnvironmentNodeRules => ({ ...KIOSK_RULES, identity: { ...KIOSK_RULES.identity, sameNodeAt, ambiguousWithin } });
const FRACTIONAL: EnvironmentNodeRules = {
  ...KIOSK_RULES,
  attributes: Object.fromEntries(Object.entries(KIOSK_RULES.attributes).map(([name, declaration]) => [name, declaration.weight ? { ...declaration, weight: declaration.weight / 9 + 0.01 } : declaration]))
};

/** Whether the candidate holds a value of the saved value's comparison kind for some weighted attribute: whether it is in the running at all. */
function sharesEvidence(saved: PreparedEnvironmentNodeIdentity, candidate: PreparedEnvironmentNodeIdentity): boolean {
  return [...saved].some(([name, value]) => candidate.get(name)?.compare === value.compare);
}

describe("EnvironmentNodeCandidateIndex.reachable", () => {
  for (const [label, rules, least, rounds] of [
    ["the kiosk rules", KIOSK_RULES, 0.15, 300],
    ["a high bar", withThresholds(0.7, 0.1), 0.6, 600],
    ["a bar below 0", withThresholds(-0.1, 0.2), -0.3, 300],
    ["a bar at 0", withThresholds(0.1, 0.1), 0, 300],
    ["fractional weights", FRACTIONAL, 0.15, 300]
  ] as const satisfies ReadonlyArray<readonly [string, EnvironmentNodeRules, number, number]>) {
    it(`lists every candidate whose full score reaches the bar, with the same ceiling as a full pass, under ${label}`, () => {
      let reached = 0;
      let skipped = 0;
      let sparseReached = 0;
      for (let round = 0; round < rounds; round += 1) {
        // Every third round the candidates are sparse, so many lack most of what the saved side has.
        presence = round % 3 === 2 ? 0.35 : 1;
        const pool = Array.from({ length: 1 + Math.floor(random() * 40) }, () => prepareEnvironmentNodeIdentity(rules, { attributes: randomAttributes() }));
        presence = 1;
        // Exact copies, which the index lays out once.
        for (let copy = Math.floor(random() * 4); copy > 0; copy -= 1) pool.splice(Math.floor(random() * pool.length), 0, pool[Math.floor(random() * pool.length)] ?? new Map());
        const saved = prepareEnvironmentNodeIdentity(rules, { attributes: randomAttributes() });
        const index = new EnvironmentNodeCandidateIndex(rules, pool);
        const entries = index.reachable(saved, least);
        const listed = new Map(entries.flatMap((entry) => entry.positions.map((position) => [position, entry] as const)));
        expect(listed.size).toBe(entries.reduce((sum, entry) => sum + entry.positions.length, 0));
        const { totals, weights } = index.ceilings(saved);
        for (const [position, entry] of listed) {
          expect(entry.total).toBeCloseTo(totals[position] ?? Number.NaN, 9);
          expect(entry.weight).toBeCloseTo(weights[position] ?? Number.NaN, 9);
          expect(preparedIdentityKey(pool[position] ?? new Map())).toBe(preparedIdentityKey(pool[entry.positions[0] ?? -1] ?? new Map()));
        }
        pool.forEach((candidate, position) => {
          const score = scorePreparedEnvironmentNode(rules, saved, candidate, false);
          if (!sharesEvidence(saved, candidate)) {
            expect(listed.has(position)).toBe(false);
            return;
          }
          if (score.normalizedScore < least - 0.001) {
            if (!listed.has(position)) skipped += 1;
            return;
          }
          reached += 1;
          if (round % 3 === 2) sparseReached += 1;
          expect(listed.has(position)).toBe(true);
        });
      }
      expect(reached).toBeGreaterThan(100);
      expect(sparseReached).toBeGreaterThan(5);
      expect(skipped).toBeGreaterThan(100);
    });
  }

  it("reads only the candidates that could reach the bar in a long list of similar nodes", () => {
    const pool = Array.from({ length: 2_000 }, (_, index) => prepareEnvironmentNodeIdentity(KIOSK_RULES, kioskNode(`r${String(index)}`, "button", `alpha entry ${String(index)} word${String(index % 10)}`, index + 1, { attributes: { handle: `h-${String(index)}` } })));
    const index = new EnvironmentNodeCandidateIndex(KIOSK_RULES, pool);
    const saved = prepareEnvironmentNodeIdentity(KIOSK_RULES, kioskNode("s", "button", "beta entry 700 word0", 701, { attributes: { handle: "h-700" } }));
    const listed = index.reachable(saved, 0.15).flatMap((entry) => entry.positions);
    expect(listed).toContain(700);
    expect(listed.length).toBeLessThan(20);
  });
});

describe("preparedIdentityKey", () => {
  it("is shared exactly by identities that score the same against anything", () => {
    const rules = KIOSK_RULES;
    const node = (attributes: EnvironmentNodeAttributeMap) => prepareEnvironmentNodeIdentity(rules, { attributes });
    const base = { role: "Button", text: "Pay  now", path: " a/b ", tags: ["x", "y"], traits: { kind: "submit", group: "a" }, area: { x: 1, y: 2, width: 3, height: 4 } };
    const same = { traits: { group: "a", kind: "submit" }, area: { x: 1, y: 2, width: 3, height: 4 }, tags: ["y", "x", "x"], path: " a/b ", text: " pay now", role: "button", note: "ignored" };
    expect(preparedIdentityKey(node(same))).toBe(preparedIdentityKey(node(base)));
    for (const changed of [{ text: "pay" }, { path: "a/c" }, { tags: ["x"] }, { traits: { kind: "submit", group: "b" } }, { area: { x: 1, y: 2, width: 3, height: 5 } }, { count: 1 }, { count: "1" }]) {
      expect(preparedIdentityKey(node({ ...base, ...changed }))).not.toBe(preparedIdentityKey(node(base)));
    }
  });
});
