import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentViewSession, renderEnvironmentView, type EnvironmentViewRendering } from "../index.ts";
import { estimateEnvironmentViewTokens } from "../estimate-text.ts";
import { testIds } from "./support.ts";

const ATTRIBUTES: EnvironmentNodeAttributes = {
  kind: { showToModel: true, modelFormat: "value" },
  label: { showToModel: true, modelFormat: "quoted" },
  chosen: { showToModel: true, modelFormat: "flag" },
  count: { showToModel: true, state: true }
};

let refs = 0;
const node = (kind: string | undefined, label: string | undefined, children: EnvironmentNode[] = [], extra: EnvironmentNode["attributes"] = {}): EnvironmentNode => ({
  ref: `r${(refs += 1)}`,
  attributes: { ...(kind === undefined ? {} : { kind }), ...(label === undefined ? {} : { label }), ...extra },
  ...(children.length > 0 ? { children } : {})
});

/** Boats to hire, no two made of the same parts: some have a notice, some a deal, some several berths. */
const boats = (count: number): EnvironmentNode =>
  node("list", undefined, Array.from({ length: count }, (_, at) => node("card", undefined, [
    ...(at % 2 === 0 ? [node("badge", `Deal ${at}`)] : []),
    node("title", `Boat number ${at}`),
    node("price", `${at} a day`),
    ...Array.from({ length: at % 5 }, (_unused, berth) => node("berth", `Berth ${at}.${berth}`)),
    ...(at % 3 === 0 ? [node("notice", `Only ${at} left`)] : [])
  ], at % 4 === 0 ? { chosen: at % 8 === 0 } : {})));

/** A forum's rows: each topic is a title row and a details row, and one of them is an announcement without its parts. */
const topics = (count: number): EnvironmentNode =>
  node("table", undefined, Array.from({ length: count }, (_, at) => [
    node("row", undefined, at === 7 ? [node("link", `Announcement ${at}`)] : [node("rank", `${at}`), node("vote", "up"), node("link", `Topic ${at}`)]),
    node("row", undefined, at === 7 ? [node("age", `${at} hours`)] : [node("score", `${at} points`), node("author", `person ${at}`), ...(at % 2 === 0 ? [node("age", `${at} hours`)] : [])])
  ]).flat());

const render = (nodes: EnvironmentNode[], tokenAllowance = 1_000_000): EnvironmentViewRendering => renderEnvironmentView({ nodes, settled: true }, testIds(nodes), { attributes: ATTRIBUTES, tokenAllowance });

const idsOf = (text: string): string[] => [...text.matchAll(/^ *\[(n\d+)\]/gmu)].map((match) => match[1]!);

describe("a run of similar entries", () => {
  it("is found among records no two of which are made of the same parts, whatever state each is in", () => {
    const nodes = [boats(40)];
    const whole = render(nodes);
    const out = render(nodes, Math.floor(whole.estimatedTokens / 2));
    expect(out.estimatedTokens).toBeLessThanOrEqual(out.allowanceEstimatedTokens);
    expect(out.runs.map(({ total }) => total)).toEqual([40]);
    expect(out.runs[0]!.shown.endIndexExclusive).toBeGreaterThan(10);
  });

  it("never joins nodes of two kinds, though they show the same attributes", () => {
    const nodes = [...Array.from({ length: 30 }, (_, at) => node("berth", `Berth number ${at}`)), ...Array.from({ length: 30 }, (_, at) => node("pier", `Pier number ${at}`))];
    expect(render(nodes, 250).runs.map(({ total }) => total)).toEqual([30, 30]);
  });

  it("takes nodes that show no kind for one kind when they show the same attributes and offer the same actions", () => {
    const line = (at: number, actions: string[]): EnvironmentNode => ({ ...node(undefined, `Line number ${at}`, [], at % 2 === 0 ? { count: at } : {}), actions });
    const nodes = [...Array.from({ length: 30 }, (_, at) => line(at, [])), ...Array.from({ length: 20 }, (_, at) => line(at, ["tap"]))];
    expect(render(nodes, 250).runs.map(({ total }) => total)).toEqual([30, 20]);
  });
});

describe("a record that is several siblings", () => {
  it("is shown and counted whole, one entry of another sort among them", () => {
    const nodes = [topics(30)];
    const ids = testIds(nodes);
    const session = new EnvironmentViewSession({ attributes: ATTRIBUTES, tokenAllowance: 600 });
    const out = session.update({ nodes, settled: true }, ids);
    const run = out.runs[0]!;
    expect(out.runs).toHaveLength(1);
    expect(run.total).toBe(30);
    expect(run.records.every((record) => record.length === 2)).toBe(true);
    expect(run.nodes).toEqual(nodes[0]!.children);
    const last = run.shown.endIndexExclusive - 1;
    expect(out.text).toContain(`"${last} points"`);
    expect(out.text).not.toContain(`"Topic ${last + 1}"`);
    const more = session.showMore({ run: run.id, startIndex: 28, endIndexExclusive: 29 });
    if (!more.ok) throw new Error(more.message);
    expect(more.text).toContain('"Topic 28"');
    expect(more.text).toContain('"28 points"');
    expect(more.text).not.toContain('"Topic 29"');
  });

  it("is found where siblings of different kinds repeat in one order", () => {
    const nodes = Array.from({ length: 40 }, (_, at) => [node("term", `Term ${at}`), node("meaning", `What term ${at} means to a sailor`)]).flat();
    const out = render([...nodes, node("note", "That is all")], 500);
    expect(out.runs.map(({ total }) => total)).toEqual([40]);
    expect(out.text).toContain("That is all");
  });
});

describe("what is cut to stand within the allowance", () => {
  it("is nothing while the view fits, to the token", () => {
    const nodes = [boats(40)];
    const whole = render(nodes);
    expect(render(nodes, whole.estimatedTokens).text).toBe(whole.text);
    expect(render(nodes, whole.estimatedTokens - 1).runs).toHaveLength(1);
  });

  it("is the long runs, and a short one stays whole", () => {
    const menu = (count: number) => node("menu", undefined, Array.from({ length: count }, (_, at) => node("choice", `Choice number ${at} of the menu`)));
    const nodes = [menu(6), boats(40), menu(9), menu(200)];
    const whole = render(nodes);
    const out = render(nodes, Math.floor(whole.estimatedTokens / 2));
    expect(out.runs.map(({ total }) => total)).toEqual([40, 200]);
  });

  it("is the list of long records, not a menu of as many words beside it", () => {
    const nodes = [node("menu", undefined, Array.from({ length: 24 }, (_, at) => node("choice", `Choice ${at}`))), boats(24)];
    const whole = render(nodes);
    const out = render(nodes, Math.floor(whole.estimatedTokens / 2));
    expect(out.runs).toHaveLength(1);
    expect(out.runs[0]!.nodes).toEqual(nodes[1]!.children);
  });

  it("is the lists in a list of lists, which still names each of them", () => {
    const nodes = [node("menu", undefined, Array.from({ length: 5 }, (_, at) => node("group", `Group ${at}`, Array.from({ length: 30 }, (_unused, choice) => node("choice", `Choice ${at}.${choice}`)))))];
    const whole = render(nodes);
    const out = render(nodes, Math.floor(whole.estimatedTokens / 2));
    expect(out.runs.map(({ total }) => total)).toEqual([30, 30, 30, 30, 30]);
    for (let at = 0; at < 5; at += 1) expect(out.text).toContain(`"Group ${at}"`);
  });

  it("is no more than it needs: no run it cut could show one entry more", () => {
    const nodes = [boats(30), node("menu", undefined, Array.from({ length: 50 }, (_, at) => node("choice", `Choice number ${at}`)))];
    const whole = render(nodes);
    for (const share of [0.8, 0.5, 0.3]) {
      const allowance = Math.floor(whole.estimatedTokens * share);
      const session = new EnvironmentViewSession({ attributes: ATTRIBUTES, tokenAllowance: allowance });
      const out = session.update({ nodes, settled: true }, testIds(nodes));
      expect(out.estimatedTokens).toBeLessThanOrEqual(allowance);
      expect(out.runs.length).toBeGreaterThan(0);
      for (const run of out.runs) {
        const next = session.showMore({ run: run.id, startIndex: run.shown.endIndexExclusive, endIndexExclusive: run.shown.endIndexExclusive + 1 });
        if (!next.ok) throw new Error(next.message);
        // Its own indent is two spaces a line deeper in the view than in the range.
        const lines = next.text.split("\n").slice(1).map((line) => `  ${line}`);
        expect(estimateEnvironmentViewTokens([out.text, ...lines].join("\n"))).toBeGreaterThan(allowance - 1);
      }
    }
  });

  it("is never replaced by a line longer than it: a view of short runs over the allowance stands as it is", () => {
    const nodes = [node("menu", undefined, [node("choice", "Yes"), node("choice", "No")])];
    const out = render(nodes, 5);
    expect(out.runs).toEqual([]);
    expect(idsOf(out.text)).toHaveLength(3);
    expect(out.estimatedTokens).toBeGreaterThan(5);
  });

  it("is in exactly one run's rest, and every other node in the view, whatever the allowance", () => {
    const nodes = [node("heading", "Harbour"), boats(40), topics(30), node("menu", undefined, Array.from({ length: 20 }, (_, at) => node("group", `Group ${at}`, Array.from({ length: 15 }, (_unused, choice) => node("choice", `Choice ${at}.${choice}`)))))];
    const ids = testIds(nodes);
    const whole = render(nodes);
    for (const allowance of [1, 200, 500, 1_000, 2_000, 4_000, whole.estimatedTokens - 1]) {
      const session = new EnvironmentViewSession({ attributes: ATTRIBUTES, tokenAllowance: allowance });
      const out = session.update({ nodes, settled: true }, ids);
      const seen = idsOf(out.text);
      for (const run of out.runs) {
        const rest = session.showMore({ run: run.id, startIndex: run.shown.endIndexExclusive, endIndexExclusive: run.total });
        if (!rest.ok) throw new Error(rest.message);
        seen.push(...idsOf(rest.text));
      }
      expect(seen.sort(), `at ${allowance}`).toEqual([...ids.values()].sort());
      if (allowance >= 1_000) expect(out.estimatedTokens).toBeLessThanOrEqual(allowance);
    }
  });

  it("is settled without reading the nodes again", () => {
    let reads = 0;
    const counted = (one: EnvironmentNode): EnvironmentNode => {
      const { label, ...rest } = one.attributes;
      const attributes = label === undefined ? rest : Object.defineProperty({ ...rest }, "label", { enumerable: true, get: () => ((reads += 1), label) });
      return { ...one, attributes: attributes as EnvironmentNode["attributes"], ...(one.children ? { children: one.children.map(counted) } : {}) };
    };
    const nodes = [counted(boats(60)), counted(topics(40))];
    const ids = testIds(nodes);
    const readsAt = (tokenAllowance: number): number => {
      reads = 0;
      renderEnvironmentView({ nodes, settled: true }, ids, { attributes: ATTRIBUTES, tokenAllowance });
      return reads;
    };
    const whole = readsAt(1_000_000);
    expect(whole).toBeGreaterThan(0);
    expect(readsAt(800)).toBe(whole);
  });
});
