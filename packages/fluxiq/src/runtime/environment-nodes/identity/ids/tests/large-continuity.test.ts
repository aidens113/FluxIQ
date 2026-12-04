// Nodes kept across views of thousands of them: how many are weighed against each other grows with
// how many there are, and a view nested as deep keeps its ids.
import { describe, expect, it, vi } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { deepEnvironmentView } from "../../../tests/deep-view.ts";
import { environmentWorkGrowth } from "../../../tests/growth.ts";
import { KIOSK_RULES } from "../../tests/kiosk-rules.ts";
import { EnvironmentNodeIds } from "../index.ts";

// Every full score is counted.
const scored = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../score/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../score/index.ts")>();
  const scorePreparedEnvironmentNode = (...args: Parameters<typeof actual.scorePreparedEnvironmentNode>): ReturnType<typeof actual.scorePreparedEnvironmentNode> => {
    scored.count += 1;
    return actual.scorePreparedEnvironmentNode(...args);
  };
  return { ...actual, scorePreparedEnvironmentNode };
});

const KEY = new Uint8Array(32).fill(5);
const row = (at: number, salt = ""): EnvironmentNode => ({ ref: `r${at}${salt}`, attributes: { role: "row", text: `Ticket ${at} to the harbour${salt}`, path: `screen/list/${at}`, area: { x: 0, y: at * 30, width: 300, height: 28 } } });
const list = (count: number, salt = ""): EnvironmentView => ({ settled: true, nodes: [{ ref: "list", attributes: { role: "list", text: "All" }, children: Array.from({ length: count }, (_, at) => row(at, salt)) }] });
/** Scores taken to keep the ids of `count` nodes of which each reads a little differently. */
const scoresFor = (count: number): { scores: number; kept: number } => {
  const ids = new EnvironmentNodeIds(KIOSK_RULES, KEY);
  const before = [...ids.assign(list(count)).values()];
  scored.count = 0;
  const after = [...ids.assign(list(count, " now")).values()];
  return { scores: scored.count, kept: after.filter((id, at) => id === before[at]).length };
};

describe("ids across views of many nodes", () => {
  it("keeps every node whose text changed, weighing it against few others however many there are", () => {
    const few = scoresFor(300);
    const many = scoresFor(1_200);
    expect(few.kept).toBe(301);
    expect(many.kept).toBe(1_201);
    expect(many.scores / few.scores).toBeLessThan(8);
    expect(many.scores).toBeLessThan(1_200 * 60);
  });

  it("takes time in step with how many there are", () => {
    const reading = (count: number): (() => void) => {
      const ids = new EnvironmentNodeIds(KIOSK_RULES, KEY);
      ids.assign(list(count));
      const next = list(count, " now");
      return () => ids.assign(next);
    };
    expect(environmentWorkGrowth(reading, 100, 1_500)).toBeLessThan(4);
  }, 120_000);

  it("gives a view ten thousand deep its ids, and keeps them", () => {
    const deep = (salt = ""): EnvironmentView => deepEnvironmentView(10_000, (level) => ({ ref: `d${level}`, attributes: { role: "group", text: `Level ${level}${level === 5_000 ? salt : ""}`, path: `at/${level}` } }));
    const ids = new EnvironmentNodeIds(KIOSK_RULES, KEY);
    const before = [...ids.assign(deep()).values()];
    expect(new Set(before).size).toBe(10_000);
    expect([...ids.assign(deep(" again")).values()]).toEqual(before);
  });
});
