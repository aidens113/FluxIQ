// Views of thousands of nodes, side by side or one inside the other: every node keeps its line,
// and what rendering takes grows with how many there are.
import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes } from "../../identity/index.ts";
import { deepEnvironmentView } from "../../tests/deep-view.ts";
import { environmentWorkGrowth } from "../../tests/growth.ts";
import type { EnvironmentViewEntry } from "../entry.ts";
import { renderEnvironmentView } from "../render.ts";
import { environmentRecordWidth, environmentViewRunsOf } from "../runs/index.ts";
import { EnvironmentViewSession } from "../session.ts";
import { TEST_ATTRIBUTES } from "./support.ts";

const idsOf = (view: EnvironmentView): Map<EnvironmentNode, string> => new Map(environmentViewNodes(view).map((node, at) => [node, `n${at + 1}`]));
const render = (view: EnvironmentView, tokenAllowance?: number) => renderEnvironmentView(view, idsOf(view), { attributes: TEST_ATTRIBUTES, ...(tokenAllowance === undefined ? {} : { tokenAllowance }) });
const step = (level: number): EnvironmentNode => ({ ref: `s${level}`, attributes: { kind: "step", label: `Step ${level}` }, actions: ["open"] });
const entry = (shape: string, ...parts: string[]): EnvironmentViewEntry => ({ node: { ref: shape, attributes: {} }, children: [], shape, parts: new Set(parts) });

describe("a view whose nodes stand one inside the other", () => {
  it("is rendered whole, ten thousand deep", () => {
    const out = render(deepEnvironmentView(10_000, step), 10_000_000);
    const lines = out.text.split("\n");
    expect(lines).toHaveLength(10_000);
    expect(lines[9_999]).toContain('[n10000] (level 9999) step "Step 9999" · open');
    expect(out.shown.size).toBe(10_000);
  });

  it("says a node's level by its indentation up to sixty-four, and past it beside its id, so no line grows with the levels", () => {
    const lines = render(deepEnvironmentView(2_000, step), 10_000_000).text.split("\n");
    expect(lines[64]).toBe(`${"  ".repeat(64)}[n65] step "Step 64" · open`);
    expect(lines[65]).toBe(`${"  ".repeat(64)}[n66] (level 65) step "Step 65" · open`);
    expect(lines[1_999]).toBe(`${"  ".repeat(64)}[n2000] (level 1999) step "Step 1999" · open`);
  });

  it("is shown in a session over again, with a list collapsed at the bottom of it", () => {
    const view = deepEnvironmentView(5_000, step);
    let last = view.nodes[0]!;
    while (last.children?.[0] !== undefined) last = last.children[0];
    last.children = Array.from({ length: 2_000 }, (_, at) => ({ ref: `r${at}`, attributes: { kind: "row", label: `Entry ${at}` } }));
    const session = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES });
    const shown = session.update(view, idsOf(view));
    expect(shown.text).toContain("(level 5000)");
    expect(session.update(view, idsOf(view)).text.length).toBeGreaterThan(0);
  });
});

describe("a view of thousands of nodes side by side", () => {
  const wide = (count: number, of: (at: number) => EnvironmentNode): EnvironmentView => ({ settled: true, nodes: [{ ref: "list", attributes: { kind: "list" }, children: Array.from({ length: count }, (_, at) => of(at)) }] });

  it.each<[string, (at: number) => EnvironmentNode]>([
    ["no two of a kind", (at) => ({ ref: `k${at}`, attributes: { kind: `kind-${at}`, label: "Open" } })],
    ["entries of one kind", (at) => ({ ref: `e${at}`, attributes: { kind: "entry", label: `Entry ${at}` } })],
    ["entries with parts of their own", (at) => ({ ref: `p${at}`, attributes: { kind: "entry" }, children: [{ ref: `o${at}`, attributes: { kind: `own-${at}` } }] })]
  ])("takes time in step with how many there are: %s", (_name, of) => {
    expect(environmentWorkGrowth((count) => () => render(wide(count, of)), 500, 10_000)).toBeLessThan(4);
  });

  it("takes time in step with its records, whatever each is made of", () => {
    // Which of the two each sibling has comes in no order.
    const part = (at: number): boolean => Math.imul(at + 1, 0x9e3779b1) >>> 31 === 1;
    const siblings = (count: number) => Array.from({ length: count }, (_, at) => entry("row", part(at) ? "rank" : "score", `own-${at}`));
    const reading = (count: number): (() => void) => {
      const all = siblings(count);
      return () => environmentViewRunsOf(all);
    };
    expect(environmentWorkGrowth(reading, 1_000, 20_000)).toBeLessThan(4);
  });
});

describe("environmentRecordWidth", () => {
  /** The rule as it is stated, every pair compared. */
  const stated = (siblings: readonly EnvironmentViewEntry[]): number => {
    const likeness = (one: EnvironmentViewEntry, other: EnvironmentViewEntry): number => {
      const common = [...one.parts].filter((part) => other.parts.has(part)).length;
      const all = one.parts.size + other.parts.size - common;
      return all === 0 ? 1 : common / all;
    };
    for (let width = 2; width * 2 <= siblings.length; width += 1) {
      const compared = siblings.slice(0, siblings.length - width);
      const exceptions = compared.filter((sibling, at) => {
        const reach = likeness(sibling, siblings[at + width]!);
        return siblings.slice(at + 1, at + width).some((nearer) => likeness(sibling, nearer) >= reach);
      });
      if (exceptions.length <= compared.length * 0.1) return width;
    }
    return 1;
  };

  it("answers as its rule does, over records of every width, with and without exceptions", () => {
    let seed = 11;
    const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
    const widths = new Map<number, number>();
    for (let list = 0; list < 2_000; list += 1) {
      const made = Array.from({ length: 1 + random(5) }, () => Array.from({ length: random(5) }, () => `p${random(6)}`));
      const siblings = Array.from({ length: random(40) }, (_, at) => entry("row", ...(random(12) === 0 ? [`q${random(4)}`] : made[at % made.length]!)));
      const width = stated(siblings);
      expect(environmentRecordWidth(siblings)).toBe(width);
      widths.set(width, (widths.get(width) ?? 0) + 1);
    }
    expect([...widths.keys()].sort()).toEqual(expect.arrayContaining([1, 2, 3, 4]));
  });
});
