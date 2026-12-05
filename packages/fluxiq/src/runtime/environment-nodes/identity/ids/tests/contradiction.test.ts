// A node keeps its id only while no weighted attribute compared exactly holds a
// different value in both views, and while no `idFrom` attribute that carries
// no weight changed its value: whether the id would be kept by its key, by a
// score, or by occurrence order among nodes nothing else tells apart.

import { describe, expect, it, vi } from "vitest";
import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import { EnvironmentNodeIds } from "../index.ts";

// Every case runs once on the indexed continuity and once on the brute-force reference.
const mode = vi.hoisted(() => ({ reference: false }));
vi.mock("../continuity.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../continuity.ts")>();
  const { bruteForcePairEnvironmentNodes } = await import("./brute-force-continuity.ts");
  return {
    ...actual,
    pairEnvironmentNodes: (...args: Parameters<typeof actual.pairEnvironmentNodes>) => (mode.reference ? bruteForcePairEnvironmentNodes(...args) : actual.pairEnvironmentNodes(...args))
  };
});

const KEY = new Uint8Array(Array.from({ length: 32 }, (_, index) => (index * 5 + 9) % 256));

/** A made-up ledger: an entry's control has an id from its text, a shown label, and an entry number the model is never shown. */
const LEDGER: EnvironmentNodeRules = {
  environmentId: "ledger",
  attributes: { text: { weight: 10, showToModel: true }, label: { weight: 30, showToModel: true }, entry: { weight: 30, compare: "exact", showToModel: false } },
  identity: { idFrom: ["text"] }
};
/** The same ledger with the entry number counting for almost nothing, so a score over every attribute still clears the bar. */
const LEDGER_ENTRY_LIGHT: EnvironmentNodeRules = { ...LEDGER, attributes: { ...LEDGER.attributes, entry: { weight: 1, compare: "exact", showToModel: false } } };
/** The ledger with an entry number that is a plain number, so it is compared exactly without saying so. */
const LEDGER_INFERRED: EnvironmentNodeRules = { ...LEDGER, attributes: { text: { weight: 10, showToModel: true }, label: { weight: 30, showToModel: true }, entry: { weight: 1, showToModel: false } } };
/** The ledger whose ids come from the entry number alone, which carries no weight. */
const LEDGER_BY_ENTRY: EnvironmentNodeRules = { ...LEDGER, attributes: { text: { weight: 10, showToModel: true }, label: { weight: 30, showToModel: true }, entry: { compare: "exact", showToModel: false } }, identity: { idFrom: ["entry"] } };

const control = (ref: string, text: string, attributes: EnvironmentNodeAttributeMap = {}): EnvironmentNode => ({ ref, attributes: { text, label: "Entry", ...attributes }, actions: ["remove"] });
const view = (...nodes: EnvironmentNode[]): EnvironmentView => ({ nodes, settled: true });

function bothPaths(name: string, body: () => void): void {
  for (const reference of [false, true]) {
    it(`${name}, on ${reference ? "the brute-force reference" : "the indexed continuity"}`, () => {
      mode.reference = reference;
      try {
        body();
      } finally {
        mode.reference = false;
      }
    });
  }
}

describe("a node whose key is held once in each view", () => {
  for (const [label, rules] of [["a weighty entry number", LEDGER], ["a light entry number", LEDGER_ENTRY_LIGHT]] as const) {
    bothPaths(`mints a new id and retires the old when a hidden exact attribute changed, under ${label}`, () => {
      const ids = new EnvironmentNodeIds(rules, KEY);
      const first = control("r-a", "Remove", { entry: "A-1" });
      const id = ids.assign(view(first)).get(first) ?? "";
      const second = control("r-b", "Remove", { entry: "B-2" });
      expect(ids.assign(view(second)).get(second)).not.toBe(id);
      expect(ids.lookup(id)).toEqual({ status: "retired" });
    });
  }

  bothPaths("does the same for a number compared exactly without saying so", () => {
    const ids = new EnvironmentNodeIds(LEDGER_INFERRED, KEY);
    const first = control("r-a", "Remove", { entry: 101 });
    const id = ids.assign(view(first)).get(first) ?? "";
    const second = control("r-b", "Remove", { entry: 102 });
    expect(ids.assign(view(second)).get(second)).not.toBe(id);
    expect(ids.lookup(id)).toEqual({ status: "retired" });
  });

  bothPaths("keeps the id while the hidden exact attribute holds the same value, or is missing on one side", () => {
    const ids = new EnvironmentNodeIds(LEDGER, KEY);
    const first = control("r-a", "Remove", { entry: "A-1" });
    const id = ids.assign(view(first)).get(first) ?? "";
    const same = control("r-a2", "Remove", { entry: " a-1 " });
    expect(ids.assign(view(same)).get(same)).toBe(id);
    const missing = control("r-a3", "Remove");
    expect(ids.assign(view(missing)).get(missing)).toBe(id);
  });
});

describe("a node whose idFrom attribute carries no weight", () => {
  bothPaths("is never handed an id across keys when that value changed", () => {
    const ids = new EnvironmentNodeIds(LEDGER_BY_ENTRY, KEY);
    const first = control("r-a", "Remove", { entry: "A-1" });
    const id = ids.assign(view(first)).get(first) ?? "";
    const second = control("r-b", "Remove", { entry: "B-2" });
    expect(ids.assign(view(second)).get(second)).not.toBe(id);
    expect(ids.lookup(id)).toEqual({ status: "retired" });
  });

  bothPaths("still keeps its id across keys when that value is only missing on one side", () => {
    const ids = new EnvironmentNodeIds(LEDGER_BY_ENTRY, KEY);
    const first = control("r-a", "Remove", { entry: "A-1" });
    const id = ids.assign(view(first)).get(first) ?? "";
    const second = control("r-b", "Remove");
    expect(ids.assign(view(second)).get(second)).toBe(id);
  });
});

describe("a node paired by its score", () => {
  bothPaths("is never paired across keys with a node whose exact attribute differs", () => {
    const ids = new EnvironmentNodeIds(LEDGER_ENTRY_LIGHT, KEY);
    const first = control("r-a", "Remove", { entry: "A-1" });
    const id = ids.assign(view(first)).get(first) ?? "";
    const relabelled = control("r-b", "Remove entry", { entry: "B-2" });
    expect(ids.assign(view(relabelled)).get(relabelled)).not.toBe(id);
    expect(ids.lookup(id)).toEqual({ status: "retired" });
  });

  bothPaths("still keeps its id across keys when the exact attribute agrees", () => {
    const ids = new EnvironmentNodeIds(LEDGER_ENTRY_LIGHT, KEY);
    const first = control("r-a", "Remove", { entry: "A-1" });
    const id = ids.assign(view(first)).get(first) ?? "";
    const relabelled = control("r-b", "Remove entry", { entry: "A-1" });
    expect(ids.assign(view(relabelled)).get(relabelled)).toBe(id);
  });
});

describe("nodes of one key that only occurrence order tells apart", () => {
  for (const [label, rules] of [["the default threshold", LEDGER_ENTRY_LIGHT], ["a threshold below 0", { ...LEDGER_ENTRY_LIGHT, identity: { ...LEDGER_ENTRY_LIGHT.identity, sameNodeAt: -0.2, ambiguousWithin: 0.1 } }]] as const) {
    bothPaths(`never pairs two whose exact attribute differs, under ${label}`, () => {
      const ids = new EnvironmentNodeIds(rules, KEY);
      const a = control("r-a", "Remove", { entry: "A-1" });
      const b = control("r-b", "Remove", { entry: "B-2" });
      const first = ids.assign(view(a, b));
      const c = control("r-c", "Remove", { entry: "C-3" });
      const d = control("r-d", "Remove", { entry: "D-4" });
      const second = ids.assign(view(c, d));
      for (const node of [c, d]) expect([first.get(a), first.get(b)]).not.toContain(second.get(node));
      expect(ids.lookup(first.get(a) ?? "")).toEqual({ status: "retired" });
      expect(ids.lookup(first.get(b) ?? "")).toEqual({ status: "retired" });
    });

    bothPaths(`keeps each node's own id when two swap places, under ${label}`, () => {
      const ids = new EnvironmentNodeIds(rules, KEY);
      const a = control("r-a", "Remove", { entry: "A-1" });
      const b = control("r-b", "Remove", { entry: "B-2" });
      const first = ids.assign(view(a, b));
      const bAgain = control("r-b2", "Remove", { entry: "B-2" });
      const aAgain = control("r-a2", "Remove", { entry: "A-1" });
      const second = ids.assign(view(bAgain, aAgain));
      expect(second.get(bAgain)).toBe(first.get(b));
      expect(second.get(aAgain)).toBe(first.get(a));
    });
  }
});
