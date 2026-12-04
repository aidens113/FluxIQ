import { describe, expect, it } from "vitest";
import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeIdentityRecord } from "../../record/index.ts";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import { prepareEnvironmentNodeIdentity } from "../../score/index.ts";
import { KIOSK_RULES } from "../../tests/kiosk-rules.ts";
import { deepEnvironmentView } from "../../../tests/deep-view.ts";
import { environmentViewNodes } from "../../ids/index.ts";
import { EnvironmentNodeCandidateIndex, matchIndexedEnvironmentNode, matchPreparedEnvironmentNode } from "../index.ts";

const WORDS = ["pay", "now", "cancel", "add", "total", "due", "12", "card", "pa", "payment", "now please"];
const ROLES = ["button", "text", "field"];

let seed = 11;
function random(): number {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
}
function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)] as T;
}
/** How likely each attribute is to be present; a sparse round lowers it, so candidates often carry one or two attributes. */
let presence = 1;
function maybe<T>(make: () => T, chance = 0.75): T | undefined {
  return random() < chance * presence ? make() : undefined;
}
/** A made-up identity; `count` is sometimes a number and sometimes a text, so one attribute carries two inferred comparison kinds. */
function randomSource(): EnvironmentNodeIdentityRecord {
  const words = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(WORDS)).join(" ");
  const row = Math.floor(random() * 4);
  const offered: Record<string, EnvironmentNodeAttributeValue | undefined> = {
    role: maybe(() => pick(ROLES), 0.9),
    text: maybe(() => words, 0.9),
    value: maybe(() => pick(WORDS), 0.3),
    handle: maybe(() => pick(["h1", "h2", "h3"])),
    path: maybe(() => `panel/list/row[${String(row)}]/${pick(ROLES)}`),
    area: maybe(() => ({ x: 20, y: row * 40 + Math.floor(random() * 30), width: 100, height: 30 })),
    tags: maybe(() => [pick(["primary", "large", "muted"]), pick(["primary", "small"])]),
    traits: maybe(() => ({ kind: pick(["submit", "reset"]), group: pick(["a", "b"]) })),
    count: maybe(() => (random() < 0.5 ? pick([1, 2, 3]) : pick(["1", "2", "two"]))),
    note: maybe(() => pick(WORDS)),
    undeclared: maybe(() => pick(WORDS))
  };
  const attributes: Record<string, EnvironmentNodeAttributeValue> = {};
  for (const [name, value] of Object.entries(offered)) if (value !== undefined) attributes[name] = value;
  return { attributes };
}

const withThresholds = (sameNodeAt: number, ambiguousWithin: number): EnvironmentNodeRules => ({ ...KIOSK_RULES, identity: { ...KIOSK_RULES.identity, sameNodeAt, ambiguousWithin } });

describe("matchIndexedEnvironmentNode", () => {
  for (const [label, rules] of [
    ["the kiosk rules", KIOSK_RULES],
    ["a wide margin", withThresholds(0.2, 0.4)],
    ["no margin", withThresholds(0.6, 0)]
  ] as const satisfies ReadonlyArray<readonly [string, EnvironmentNodeRules]>) {
    it(`gives the same answer as scoring every candidate, under ${label}`, () => {
      let matched = 0;
      let ambiguous = 0;
      for (let round = 0; round < 400; round += 1) {
        // Every third round the candidates are sparse, so many lack most of what the saved side has.
        presence = round % 3 === 2 ? 0.35 : 1;
        const pool = Array.from({ length: 1 + Math.floor(random() * 25) }, () => prepareEnvironmentNodeIdentity(rules, randomSource()));
        presence = 1;
        // Exact copies tie exactly, and the index lays them out once.
        for (let copy = Math.floor(random() * 3); copy > 0; copy -= 1) pool.splice(Math.floor(random() * pool.length), 0, pool[Math.floor(random() * pool.length)] ?? new Map());
        const eligible = pool.map(() => random() < 0.8);
        const saved = prepareEnvironmentNodeIdentity(rules, randomSource());
        const index = new EnvironmentNodeCandidateIndex(rules, pool);
        const positions = pool.flatMap((_, position) => (eligible[position] ? [position] : []));
        const expected = matchPreparedEnvironmentNode(rules, saved, positions.map((position) => pool[position] ?? new Map()));
        const actual = matchIndexedEnvironmentNode(rules, saved, index, (position) => eligible[position] === true);
        expect(actual.status).toBe(expected.status);
        const quick = matchIndexedEnvironmentNode(rules, saved, index, (position) => eligible[position] === true, { allRivals: false });
        expect(quick.status).toBe(expected.status);
        if (expected.status === "matched" && quick.status === "matched") expect(quick.index).toBe(positions[expected.index]);
        if (expected.status === "matched" && actual.status === "matched") {
          matched += 1;
          expect(actual.index).toBe(positions[expected.index]);
          expect(actual.score).toEqual(expected.score);
        }
        if (expected.status === "ambiguous" && actual.status === "ambiguous") {
          ambiguous += 1;
          expect(actual.indexes).toEqual(expected.indexes.map((position) => positions[position]));
        }
      }
      expect(matched).toBeGreaterThan(10);
      if ((rules.identity.ambiguousWithin ?? 0.2) > 0) expect(ambiguous).toBeGreaterThan(10);
    });
  }
});

describe("matchIndexedEnvironmentNode over many nodes", () => {
  const ticket = (at: number, text = `Ticket ${at}`): Record<string, EnvironmentNodeAttributeValue> => ({ role: "row", text, handle: `h${at}`, path: `panel/list/row[${String(at)}]`, area: { x: 0, y: at * 30, width: 300, height: 28 } });

  it.each<[string, ReturnType<typeof deepEnvironmentView>]>([
    ["ten thousand deep", deepEnvironmentView(10_000, (level) => ({ ref: `d${level}`, attributes: ticket(level) }))],
    ["ten thousand wide", { settled: true, nodes: Array.from({ length: 10_000 }, (_, at) => ({ ref: `w${at}`, attributes: ticket(at) })) }]
  ])("finds the one node, and refuses two alike, as scoring every one does: %s", (_name, view) => {
    const pool = environmentViewNodes(view).map((node) => prepareEnvironmentNodeIdentity(KIOSK_RULES, node));
    expect(pool).toHaveLength(10_000);
    const saved = prepareEnvironmentNodeIdentity(KIOSK_RULES, { attributes: ticket(7_777) });
    const index = new EnvironmentNodeCandidateIndex(KIOSK_RULES, pool);
    expect(matchPreparedEnvironmentNode(KIOSK_RULES, saved, pool)).toMatchObject({ status: "matched", index: 7_777 });
    expect(matchIndexedEnvironmentNode(KIOSK_RULES, saved, index, () => true)).toMatchObject({ status: "matched", index: 7_777 });
    expect(matchIndexedEnvironmentNode(KIOSK_RULES, saved, index, (position) => position !== 7_777).status).toBe(matchPreparedEnvironmentNode(KIOSK_RULES, saved, pool.filter((_, at) => at !== 7_777)).status);
    const twins = [...pool, pool[7_777]!];
    const all = new EnvironmentNodeCandidateIndex(KIOSK_RULES, twins);
    expect(matchPreparedEnvironmentNode(KIOSK_RULES, saved, twins)).toMatchObject({ status: "ambiguous", indexes: [7_777, 10_000] });
    for (const allRivals of [true, false]) expect(matchIndexedEnvironmentNode(KIOSK_RULES, saved, all, () => true, { allRivals })).toMatchObject({ status: "ambiguous", indexes: [7_777, 10_000] });
  });
});
