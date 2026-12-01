import { describe, expect, it, vi } from "vitest";
import { environmentNodeKeyDigest, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import { KIOSK_RULES } from "../../tests/kiosk-rules.ts";
import { EnvironmentNodeIds, environmentNodeEvidence, environmentNodeKeyParts, environmentViewNodes, pairEnvironmentNodes } from "../index.ts";
import { bruteForcePairEnvironmentNodes } from "./brute-force-continuity.ts";

// Every `assign` below runs once on the indexed continuity and once on the brute-force reference.
const mode = vi.hoisted(() => ({ reference: false }));
vi.mock("../continuity.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../continuity.ts")>();
  const { bruteForcePairEnvironmentNodes } = await import("./brute-force-continuity.ts");
  return {
    ...actual,
    pairEnvironmentNodes: (...args: Parameters<typeof actual.pairEnvironmentNodes>) => (mode.reference ? bruteForcePairEnvironmentNodes(...args) : actual.pairEnvironmentNodes(...args))
  };
});

/** The key Core holds for these runs; the fast and reference assignments share it, as one environment's runs do. */
const KEY = new Uint8Array(Array.from({ length: 32 }, (_, index) => (index * 13 + 1) % 256));

const WORDS = ["pay", "payment", "now", "total", "due", "12", "12.50", "card", "add", "item", "a", "ad", "cancel", "basket", "x"];
const ROLES = ["button", "text", "field", "group"];

let seed = 7;
function random(): number {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
}
function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)] as T;
}
function chance(probability: number): boolean {
  return random() < probability;
}

function randomText(): string {
  const words = Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(WORDS));
  return chance(0.1) ? `  ${words.join("  ").toUpperCase()} ` : words.join(" ");
}

/** A changed text: the same, a slice of its characters (so one holds the other), a word more or less, or a word changed. */
function changedText(text: string): string {
  const words = text.trim().split(/\s+/);
  switch (Math.floor(random() * 6)) {
    case 0: {
      const start = Math.floor(random() * Math.max(1, text.length - 1));
      const slice = text.slice(start, start + 1 + Math.floor(random() * text.length));
      return slice.trim() ? slice : text;
    }
    case 1:
      return `${text} ${pick(WORDS)}`;
    case 2:
      return words.length > 1 ? words.slice(1).join(" ") : `${pick(WORDS)} ${text}`;
    case 3:
      return words.map((word) => (chance(0.4) ? pick(WORDS) : word)).join(" ");
    case 4:
      return randomText();
    default:
      return text;
  }
}

function randomAttributes(): EnvironmentNodeAttributeMap {
  const row = Math.floor(random() * 12);
  const role = pick(ROLES);
  const attributes: EnvironmentNodeAttributeMap = { role, text: randomText(), path: `panel/list/row[${String(row)}]/${role}`, area: { x: pick([20, 20, 180, 400]), y: row * 40, width: pick([100, 100, 30]), height: 30 } };
  if (chance(0.5)) attributes.handle = pick(["pay", "refund", "cart", "menu", "h1", "h2"]);
  if (chance(0.3)) attributes.tags = [pick(["primary", "large", "muted"]), pick(["primary", "small"])];
  if (chance(0.3)) attributes.traits = { kind: pick(["submit", "reset"]), group: pick(["a", "b"]) };
  if (chance(0.3)) attributes.count = chance(0.5) ? Math.floor(random() * 3) : pick(["1", "2", "two"]);
  if (chance(0.2)) attributes.value = pick(WORDS);
  return attributes;
}

/** The node as the next view shows it: kept, moved, relabelled, its handle changed or lost, its secret value changed. */
function changedNode(node: EnvironmentNode, ref: string): EnvironmentNode {
  const attributes: Record<string, unknown> = { ...node.attributes };
  if (chance(0.4) && typeof attributes.text === "string") attributes.text = changedText(attributes.text);
  if (chance(0.15)) {
    const area = attributes.area as { x: number; y: number; width: number; height: number };
    attributes.area = { ...area, x: area.x + pick([0, 0, 60]), y: area.y + pick([-40, 40, 7]) };
  }
  if (chance(0.1)) attributes.handle = pick(["pay", "refund", "cart", "next"]);
  if (chance(0.1)) delete attributes.handle;
  if (node.secret && chance(0.5)) attributes.value = `secret-${String(Math.floor(random() * 1000))}`;
  return { ...node, ref, attributes: attributes as EnvironmentNodeAttributeMap };
}

function freshNode(ref: string): EnvironmentNode {
  const secret = chance(0.1);
  const attributes = randomAttributes();
  if (secret) attributes.value = `secret-${String(Math.floor(random() * 1000))}`;
  return { ref, attributes, ...(secret ? { secret: ["value"] } : {}) };
}

/** The next view: some nodes removed, the rest kept or changed, some added, some duplicated exactly, the order partly shuffled, sometimes nested. */
function nextView(nodes: readonly EnvironmentNode[], round: number): EnvironmentNode[] {
  const next: EnvironmentNode[] = [];
  nodes.forEach((node, index) => {
    if (chance(0.15)) return;
    next.push(chance(0.5) ? { ...node, ref: `${String(round)}-${String(index)}` } : changedNode(node, `${String(round)}-${String(index)}`));
    if (chance(0.05)) next.push({ ...node, ref: `${String(round)}-${String(index)}-copy` });
  });
  const added = Math.floor(random() * 8);
  for (let index = 0; index < added; index += 1) next.splice(Math.floor(random() * (next.length + 1)), 0, freshNode(`${String(round)}-new-${String(index)}`));
  for (let swap = 0; swap < 3 && next.length > 1; swap += 1) {
    const left = Math.floor(random() * next.length);
    const right = Math.floor(random() * next.length);
    [next[left], next[right]] = [next[right] as EnvironmentNode, next[left] as EnvironmentNode];
  }
  return next;
}

/** Wraps a few nodes as children of the one before them, so the tree is walked too. */
function nested(nodes: readonly EnvironmentNode[]): EnvironmentView {
  const roots: EnvironmentNode[] = [];
  for (const node of nodes) {
    const parent = roots.at(-1);
    if (parent && chance(0.1)) roots[roots.length - 1] = { ...parent, children: [...(parent.children ?? []), node] };
    else roots.push(node);
  }
  return { nodes: roots, settled: true };
}

const withThresholds = (sameNodeAt: number, ambiguousWithin: number): EnvironmentNodeRules => ({ ...KIOSK_RULES, identity: { ...KIOSK_RULES.identity, sameNodeAt, ambiguousWithin } });
const FRACTIONAL: EnvironmentNodeRules = {
  ...KIOSK_RULES,
  attributes: Object.fromEntries(Object.entries(KIOSK_RULES.attributes).map(([name, declaration]) => [name, declaration.weight ? { ...declaration, weight: declaration.weight / 7 + 0.013 } : declaration]))
};

/** Position outweighs everything else, so the search by box centre decides which candidates are read. */
const POSITION_HEAVY: EnvironmentNodeRules = { ...KIOSK_RULES, attributes: { ...KIOSK_RULES.attributes, area: { weight: 60 }, text: { weight: 4 }, path: { weight: 2, compare: "path" } } };

describe("indexed continuity", () => {
  for (const [label, rules] of [
    ["the kiosk rules", KIOSK_RULES],
    ["a wide margin and a low threshold", withThresholds(0.1, 0.4)],
    ["no margin", withThresholds(0.6, 0)],
    ["a threshold below 0", withThresholds(-0.2, 0.1)],
    ["fractional weights", FRACTIONAL],
    ["position outweighing the rest", POSITION_HEAVY],
    ["ids from the role and text alone", { ...KIOSK_RULES, identity: { idFrom: ["role", "text"] } }],
    // Few keys, so most nodes share theirs with many others and are told apart, or rejected, within it.
    ["ids from the role alone", { ...KIOSK_RULES, identity: { idFrom: ["role"] } }],
    ["ids from the role alone, a threshold below 0", { ...KIOSK_RULES, identity: { idFrom: ["role"], sameNodeAt: -0.2, ambiguousWithin: 0.1 } }],
    // The handle makes the id with no weight, so only its own value, never a score, tells two handles apart.
    ["ids from an unweighted handle and the role", { ...KIOSK_RULES, attributes: { ...KIOSK_RULES.attributes, handle: { compare: "exact" } }, identity: { idFrom: ["handle", "role"] } }]
  ] as const satisfies ReadonlyArray<readonly [string, EnvironmentNodeRules]>) {
    it(`gives every id and lookup the brute-force reference gives, under ${label}`, () => {
      let kept = 0;
      for (let run = 0; run < 12; run += 1) {
        const fast = new EnvironmentNodeIds(rules, KEY);
        const reference = new EnvironmentNodeIds(rules, KEY);
        const given = new Set<string>(["nzzzz"]);
        let nodes = Array.from({ length: 20 + Math.floor(random() * 60) }, (_, index) => freshNode(`0-${String(index)}`));
        let previousIds = new Map<EnvironmentNode, string>();
        for (let round = 1; round <= 5; round += 1) {
          const view = nested(nodes);
          mode.reference = false;
          const fastIds = fast.assign(view);
          mode.reference = true;
          const referenceIds = reference.assign(view);
          mode.reference = false;
          expect([...fastIds]).toEqual([...referenceIds]);
          for (const id of fastIds.values()) given.add(id);
          for (const id of given) expect(fast.lookup(id)).toEqual(reference.lookup(id));
          const before = new Set(previousIds.values());
          kept += [...fastIds.values()].filter((id) => before.has(id)).length;
          previousIds = new Map(fastIds);
          nodes = nextView(nodes, round);
        }
      }
      expect(kept).toBeGreaterThan(100);
    });
  }
});

describe("pairEnvironmentNodes", () => {
  it("pairs exactly as the brute-force reference, including nodes whose key changed", () => {
    const keyed = (view: EnvironmentView) => environmentViewNodes(view).map((node) => ({ key: environmentNodeKeyDigest(environmentNodeKeyParts(KIOSK_RULES, node)), ...environmentNodeEvidence(KIOSK_RULES, node) }));
    let byScore = 0;
    for (let run = 0; run < 40; run += 1) {
      const nodes = Array.from({ length: 20 + Math.floor(random() * 60) }, (_, index) => freshNode(`0-${String(index)}`));
      const previous = keyed(nested(nodes));
      const current = keyed(nested(nextView(nodes, 1)));
      mode.reference = false;
      const fast = pairEnvironmentNodes(KIOSK_RULES, current, previous);
      const reference = bruteForcePairEnvironmentNodes(KIOSK_RULES, current, previous);
      const positions = (pairs: ReadonlyMap<(typeof current)[number], (typeof previous)[number]>) => [...pairs].map(([node, partner]) => [current.indexOf(node), previous.indexOf(partner)]);
      expect(positions(fast)).toEqual(positions(reference));
      byScore += [...fast].filter(([node, partner]) => node.key !== partner.key).length;
    }
    expect(byScore).toBeGreaterThan(50);
  });
});

/** A made-up shop environment whose ids come from a control's text alone, with a weighted, shown label beside it. */
const SHOP: EnvironmentNodeRules = {
  environmentId: "shop",
  attributes: { text: { weight: 24, showToModel: true, modelFormat: "quoted" }, label: { weight: 20, showToModel: true } },
  identity: { idFrom: ["text"] }
};
/** The same shop with the text outweighing the label, so that a score over every weighted attribute would still call two different labels one node. */
const SHOP_TEXT_HEAVY: EnvironmentNodeRules = { ...SHOP, attributes: { text: { weight: 100, showToModel: true }, label: { weight: 10, showToModel: true } } };
const addButton = (ref: string, label?: string): EnvironmentNode => ({ ref, attributes: label === undefined ? { text: "Add" } : { text: "Add", label }, actions: ["press"] });
const shopView = (...nodes: EnvironmentNode[]): EnvironmentView => ({ nodes, settled: true });

describe("continuity within one key", () => {
  for (const reference of [false, true]) {
    const path = reference ? "the brute-force reference" : "the indexed continuity";
    for (const [label, rules] of [["the shop rules", SHOP], ["the text outweighing the label", SHOP_TEXT_HEAVY]] as const) {
      it(`gives a node the scorer rejects a new id and retires its predecessor's, on ${path} under ${label}`, () => {
        mode.reference = reference;
        try {
          const ids = new EnvironmentNodeIds(rules, KEY);
          const milk = addButton("r-milk", "Milk");
          const eggs = addButton("r-eggs", "Eggs");
          const first = ids.assign(shopView(milk, eggs));
          const eggsAgain = addButton("r-eggs-2", "Eggs");
          const bread = addButton("r-bread", "Bread");
          const second = ids.assign(shopView(eggsAgain, bread));
          expect(second.get(eggsAgain)).toBe(first.get(eggs));
          expect(second.get(bread)).not.toBe(first.get(milk));
          expect(ids.lookup(first.get(milk) ?? "")).toEqual({ status: "retired" });
          expect(ids.lookup(second.get(bread) ?? "")).toEqual({ status: "current", node: bread });
        } finally {
          mode.reference = false;
        }
      });
    }

    it(`still pairs true twins, and nodes nothing beyond the key tells apart, in occurrence order on ${path}`, () => {
      mode.reference = reference;
      try {
        const ids = new EnvironmentNodeIds(SHOP, KEY);
        const twins = [addButton("a", "Milk"), addButton("b", "Milk"), addButton("c", "Milk")];
        const bare = [addButton("d"), addButton("e")];
        const first = ids.assign(shopView(...twins, ...bare));
        const twinsAgain = twins.map((node) => ({ ...node, ref: `${node.ref}-2` }));
        const bareAgain = bare.map((node) => ({ ...node, ref: `${node.ref}-2` }));
        const second = ids.assign(shopView(...twinsAgain, ...bareAgain));
        twinsAgain.forEach((node, index) => expect(second.get(node)).toBe(first.get(twins[index] as EnvironmentNode)));
        bareAgain.forEach((node, index) => expect(second.get(node)).toBe(first.get(bare[index] as EnvironmentNode)));
      } finally {
        mode.reference = false;
      }
    });
  }
});

describe("continuity within one key, with and without evidence beyond it", () => {
  for (const reference of [false, true]) {
    it(`never ties a node with nothing beyond its key to one with something, on ${reference ? "the brute-force reference" : "the indexed continuity"}`, () => {
      mode.reference = reference;
      try {
        const ids = new EnvironmentNodeIds(SHOP, KEY);
        const milk = addButton("r-milk", "Milk");
        const plain = addButton("r-plain");
        const first = ids.assign(shopView(milk, plain));
        const plainAgain = addButton("r-plain-2");
        const second = ids.assign(shopView(plainAgain));
        expect(second.get(plainAgain)).toBe(first.get(plain));
        expect(ids.lookup(first.get(milk) ?? "")).toEqual({ status: "retired" });
      } finally {
        mode.reference = false;
      }
    });
  }

  it("pairs exactly as the brute-force reference over buttons sharing a few keys, some labelled and some not", () => {
    const LABELS = ["Milk", "Eggs", "Bread", "Milk tea", "Oat milk", undefined, undefined];
    const randomButton = (ref: string): EnvironmentNode => {
      const label = pick(LABELS);
      return { ref, attributes: { text: pick(["Add", "Remove"]), ...(label === undefined ? {} : { label }) } };
    };
    let tied = 0;
    for (const rules of [SHOP, SHOP_TEXT_HEAVY, { ...SHOP, identity: { ...SHOP.identity, sameNodeAt: -0.1 } }]) {
      const keyed = (nodes: readonly EnvironmentNode[]) => nodes.map((node) => ({ key: environmentNodeKeyDigest(environmentNodeKeyParts(rules, node)), ...environmentNodeEvidence(rules, node) }));
      for (let run = 0; run < 60; run += 1) {
        const before = Array.from({ length: 2 + Math.floor(random() * 14) }, (_, index) => randomButton(`a-${String(index)}`));
        const after = before.filter(() => chance(0.7)).map((node) => (chance(0.3) ? randomButton(`${node.ref}-x`) : { ...node, ref: `${node.ref}-2` }));
        for (let added = Math.floor(random() * 5); added > 0; added -= 1) after.splice(Math.floor(random() * (after.length + 1)), 0, randomButton(`new-${String(added)}`));
        const previous = keyed(before);
        const current = keyed(after);
        const fast = pairEnvironmentNodes(rules, current, previous);
        const reference = bruteForcePairEnvironmentNodes(rules, current, previous);
        const positions = (pairs: ReadonlyMap<(typeof current)[number], (typeof previous)[number]>) => [...pairs].map(([node, partner]) => [current.indexOf(node), previous.indexOf(partner)]);
        expect(positions(fast)).toEqual(positions(reference));
        tied += [...fast].filter(([node, partner]) => node.key === partner.key).length;
      }
    }
    expect(tied).toBeGreaterThan(100);
  });
});
