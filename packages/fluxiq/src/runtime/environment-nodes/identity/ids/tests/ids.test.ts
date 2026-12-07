import { describe, expect, it, vi } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import { KIOSK_RULES, kioskNode } from "../../tests/kiosk-rules.ts";
import { EnvironmentNodeIds, environmentNodeKeyParts } from "../index.ts";

const hashed = vi.hoisted(() => [] as string[][]);
vi.mock("@fluxiq/contracts/environment-nodes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fluxiq/contracts/environment-nodes")>();
  return {
    ...actual,
    environmentNodeKeyDigest: (parts: readonly string[], key?: Uint8Array) => {
      hashed.push([...parts]);
      return actual.environmentNodeKeyDigest(parts, key);
    }
  };
});
const { environmentNodeKeyDigest } = await vi.importActual<typeof import("@fluxiq/contracts/environment-nodes")>("@fluxiq/contracts/environment-nodes");

/** The key Core holds for these tests' runs, and another such key. */
const KEY = new Uint8Array(Array.from({ length: 32 }, (_, index) => (index * 7 + 3) % 256));
const OTHER_KEY = new Uint8Array(Array.from({ length: 32 }, (_, index) => (index * 11 + 5) % 256));

const view = (...nodes: EnvironmentNode[]): EnvironmentView => ({ nodes, settled: true });
const fresh = (rules: EnvironmentNodeRules = KIOSK_RULES, key: Uint8Array = KEY) => new EnvironmentNodeIds(rules, key);
const idOf = (ids: ReadonlyMap<EnvironmentNode, string>, node: EnvironmentNode) => ids.get(node);
/** The kiosk rules with the label counting for less, so that a path and a position outweigh a changed label. */
const LABEL_LIGHT: EnvironmentNodeRules = { ...KIOSK_RULES, attributes: { ...KIOSK_RULES.attributes, text: { weight: 8 } } };

describe("EnvironmentNodeIds", () => {
  const menu = () => [
    kioskNode("r1", "button", "Pay", 1, { attributes: { handle: "pay" } }),
    kioskNode("r2", "button", "Refund", 2, { attributes: { handle: "refund" } }),
    kioskNode("r3", "text", "Total 12.50", 3)
  ];

  it("gives every node in the tree an n-prefixed base32 id of at least four characters", () => {
    const child = kioskNode("c", "text", "Inside", 5);
    const parent = kioskNode("p", "group", "Basket", 4, { children: [child] });
    const ids = fresh().assign(view(...menu(), parent));
    expect(ids.size).toBe(5);
    for (const id of ids.values()) expect(id).toMatch(/^n[a-z2-7]{4,}$/);
    expect(new Set(ids.values()).size).toBe(5);
    expect(ids.get(child)).toBeDefined();
  });

  it("is stable across two fresh runs under the same key, whatever the client's refs", () => {
    const first = [...fresh().assign(view(...menu())).values()];
    const again = menu().map((node) => ({ ...node, ref: `other-${node.ref}` }));
    const second = [...fresh().assign(view(...again)).values()];
    expect(second).toEqual(first);
  });

  it("gives other ids under another key", () => {
    const first = [...fresh().assign(view(...menu())).values()];
    const other = [...fresh(KIOSK_RULES, OTHER_KEY).assign(view(...menu())).values()];
    expect(other).toHaveLength(first.length);
    other.forEach((id, index) => expect(id).not.toBe(first[index]));
  });

  it("depends on the key Core holds, so an id is never the plain digest of its idFrom values", () => {
    // `pin` makes the id, is shown to no model and is not marked secret.
    const rules: EnvironmentNodeRules = { environmentId: "kiosk", attributes: { pin: { weight: 10, compare: "exact", showToModel: false }, text: { weight: 24, showToModel: true } }, identity: { idFrom: ["pin"] } };
    const nodes = ["4821", "0000", "1234", "9999"].map((pin, index) => ({ ref: `r${String(index)}`, attributes: { pin, text: "Field" } }));
    const ids = fresh(rules).assign(view(...nodes));
    for (const node of nodes) {
      const parts = environmentNodeKeyParts(rules, node);
      expect(ids.get(node)).toBe(`n${environmentNodeKeyDigest(parts, KEY).slice(0, 4)}`);
      expect(ids.get(node)?.startsWith(`n${environmentNodeKeyDigest(parts).slice(0, 4)}`)).toBe(false);
    }
  });

  it("hashes the environment id and the idFrom values in order, and nothing else", () => {
    const node = kioskNode("r", "button", "Pay", 1, { attributes: { handle: "pay", note: "aside", undeclared: "x" } });
    const ids = fresh().assign(view(node));
    expect(environmentNodeKeyParts(KIOSK_RULES, node)).toEqual(["kiosk", "s:pay", "s:Pay"]);
    const digest = environmentNodeKeyDigest(environmentNodeKeyParts(KIOSK_RULES, node), KEY);
    expect(ids.get(node)).toBe(`n${digest.slice(0, 4)}`);
    const otherRole = kioskNode("q", "link", "Pay", 7, { attributes: { handle: "pay" } });
    expect(environmentNodeKeyParts(KIOSK_RULES, otherRole)).toEqual(["kiosk", "s:pay", "s:Pay"]);
  });

  it("lengthens an id when its first characters collide with one already given out", () => {
    const [left, right] = collidingNodes();
    const ids = fresh().assign(view(left, right));
    const leftId = ids.get(left) ?? "";
    const rightId = ids.get(right) ?? "";
    expect(leftId).toHaveLength(5);
    expect(rightId).toHaveLength(6);
    expect(rightId.startsWith(leftId)).toBe(true);
  });

  it("keeps a node's id when its label changes and a stable handle stays", () => {
    const run = fresh();
    const before = kioskNode("r", "text", "Unread 3", 1, { attributes: { handle: "unread" } });
    const after = kioskNode("r", "text", "Unread 4", 1, { attributes: { handle: "unread" } });
    const first = run.assign(view(...menu(), before));
    const second = run.assign(view(...menu(), after));
    expect(idOf(second, after)).toBe(idOf(first, before));
  });

  it("keeps a changed label's id with no handle when the label keeps enough words", () => {
    const run = fresh();
    const before = kioskNode("r", "text", "Total due 12.50", 3);
    const after = kioskNode("r", "text", "Total due 14.00", 3);
    const first = run.assign(view(kioskNode("a", "button", "Pay", 1), before));
    const second = run.assign(view(kioskNode("a", "button", "Pay", 1), after));
    expect(idOf(second, after)).toBe(idOf(first, before));
  });

  it("keeps a short changed label's id only when its path and position outweigh the label", () => {
    const before = kioskNode("r", "text", "Total 12.50", 3);
    const after = kioskNode("r", "text", "Total 14.00", 3);
    const pay = kioskNode("a", "button", "Pay", 1);

    const heavyLabel = fresh();
    const firstHeavy = heavyLabel.assign(view(pay, before));
    const secondHeavy = heavyLabel.assign(view(pay, after));
    expect(idOf(secondHeavy, after)).not.toBe(idOf(firstHeavy, before));
    expect(heavyLabel.lookup(idOf(firstHeavy, before) ?? "")).toEqual({ status: "retired" });

    const lightLabel = fresh(LABEL_LIGHT);
    const firstLight = lightLabel.assign(view(pay, before));
    const secondLight = lightLabel.assign(view(pay, after));
    expect(idOf(secondLight, after)).toBe(idOf(firstLight, before));
  });

  it("retires a removed node's id while absent, and preserves its identical hash cleanly across repeated SPA revisits", () => {
    const run = fresh();
    const nodes = menu();
    const first = run.assign(view(...nodes));
    const refundId = idOf(first, nodes[1] as EnvironmentNode) ?? "";
    const remaining = [nodes[0], nodes[2]] as EnvironmentNode[];
    run.assign(view(...remaining));
    expect(run.lookup(refundId)).toEqual({ status: "retired" });
    expect(run.lookup(idOf(first, nodes[0] as EnvironmentNode) ?? "")).toEqual({ status: "current", node: nodes[0] });
    expect(run.lookup("nzzzz")).toEqual({ status: "unknown" });

    // Navigating away and back repeatedly must preserve the exact short hash without suffix growth (crates.io / arXiv).
    for (let visit = 0; visit < 4; visit += 1) {
      run.assign(view(...remaining));
      expect(run.lookup(refundId)).toEqual({ status: "retired" });
      const back = kioskNode(`r2-visit-${String(visit)}`, "button", "Refund", 2, { attributes: { handle: "refund" } });
      const backMap = run.assign(view(...remaining, back));
      const backId = idOf(backMap, back) ?? "";
      expect(backId).toBe(refundId);
      expect(run.lookup(refundId)).toEqual({ status: "current", node: back });
    }
  });

  it("keeps active handles short (5 chars) instead of growing 5->8 chars when retired nodes from prior SPA views contradict", () => {
    const rules: EnvironmentNodeRules = {
      environmentId: "kiosk",
      attributes: {
        text: { weight: 24, showToModel: true },
        place: { weight: 30, compare: "exact", showToModel: false }
      },
      identity: { idFrom: ["text"] }
    };
    const run = fresh(rules);
    const seen = new Set<string>();
    for (let visit = 0; visit < 6; visit += 1) {
      const node = { ref: `v-${visit}`, attributes: { text: "1 day ago", place: `route-${visit}` }, actions: ["press"] };
      const assigned = run.assign(view(node));
      const assignedId = idOf(assigned, node) ?? "";
      expect(assignedId).toHaveLength(5);
      expect(seen.has(assignedId)).toBe(false);
      seen.add(assignedId);
      // Intermediate empty shell view forces retirement between routes (crates.io SPA shell behavior):
      run.assign(view());
      expect(run.lookup(assignedId)).toEqual({ status: "retired" });
    }
  });

  it("keeps every id when the view is reordered", () => {
    const run = fresh();
    const nodes = menu();
    const first = run.assign(view(...nodes));
    const reordered = [nodes[2], nodes[0], nodes[1]] as EnvironmentNode[];
    const second = run.assign(view(...reordered));
    for (const node of nodes) expect(idOf(second, node)).toBe(idOf(first, node));
  });

  it("tells identical nodes apart by occurrence, and keeps each id by position when one is removed", () => {
    const run = fresh();
    const rows = Array.from({ length: 10 }, (_, index) => kioskNode(`add-${String(index)}`, "button", "Add", index + 1));
    const first = run.assign(view(...rows));
    expect(new Set(rows.map((row) => idOf(first, row))).size).toBe(10);
    const removed = rows[4] as EnvironmentNode;
    const kept = rows.filter((row) => row !== removed).map((row) => ({ ...row }));
    const second = run.assign(view(kioskNode("new", "text", "Offer", 20), ...kept));
    kept.forEach((row, index) => expect(idOf(second, row)).toBe(idOf(first, rows.filter((item) => item !== removed)[index] as EnvironmentNode)));
    expect(run.lookup(idOf(first, removed) ?? "")).toEqual({ status: "retired" });
  });

  it("never hashes a secret attribute, and keeps a secret node's id when only that attribute changes", () => {
    const rules: EnvironmentNodeRules = { ...KIOSK_RULES, identity: { idFrom: ["handle", "text", "value"] } };
    const run = fresh(rules);
    hashed.length = 0;
    const before = kioskNode("f", "field", "Code", 1, { attributes: { value: "4921-first" }, secret: ["value"] });
    const after = kioskNode("f", "field", "Code", 1, { attributes: { value: "7730-second" }, secret: ["value"] });
    expect(environmentNodeKeyParts(rules, before)).toEqual(["kiosk", "", "s:Code", ""]);
    const first = run.assign(view(before));
    const second = run.assign(view(after));
    expect(idOf(second, after)).toBe(idOf(first, before));
    expect(hashed.length).toBeGreaterThan(0);
    expect(JSON.stringify(hashed)).not.toMatch(/4921|7730/);
  });

  it("keeps an id when only an undeclared or weightless attribute changes", () => {
    const run = fresh();
    const before = kioskNode("b", "text", "Inbox", 2, { attributes: { badge: "3", note: "old", hint: "a" } });
    const after = kioskNode("b", "text", "Inbox", 2, { attributes: { badge: "9", note: "new", hint: "b" } });
    const first = run.assign(view(...menu(), before));
    const second = run.assign(view(...menu(), after));
    expect(idOf(second, after)).toBe(idOf(first, before));
  });
});

/** Two kiosk nodes whose keyed digests share their first four characters, found by search. */
function collidingNodes(): [EnvironmentNode, EnvironmentNode] {
  const seen = new Map<string, EnvironmentNode>();
  for (let index = 0; index < 200_000; index += 1) {
    const node = kioskNode(`r${String(index)}`, "text", `entry ${String(index)}`, 1);
    const prefix = environmentNodeKeyDigest(environmentNodeKeyParts(KIOSK_RULES, node), KEY).slice(0, 4);
    const earlier = seen.get(prefix);
    if (earlier) return [earlier, node];
    seen.set(prefix, node);
  }
  throw new Error("no collision found");
}
