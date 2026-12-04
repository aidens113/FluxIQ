// The state engine's domain over views of many nodes, and recordings of many calls: what is the
// same is read once, depth never matters, and the rules answer as they are stated.
import { describe, expect, it, vi } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { clientGatewayTraceStateRecording, ClientGatewayTraceStateWalker, readClientGatewayTraceOperation, type ClientGatewayTraceStateRecordedCall, type ClientGatewayTraceStateSight } from "../../../../../client-gateway/index.ts";
import { environmentNodeIdentityValue, environmentNodeRules, environmentViewNodes } from "../../../../../runtime/environment-nodes/index.ts";
import { deepEnvironmentView } from "../../../../../runtime/environment-nodes/tests/deep-view.ts";
import { environmentWorkGrowth } from "../../../../../runtime/environment-nodes/tests/growth.ts";
import { environmentNames } from "../../../names/index.ts";
import { kioskEnvironment, kioskNode } from "../../../tests/made-up-environment.ts";
import { environmentCanonicalText } from "../canonical.ts";
import { environmentTraceStateDomain, EnvironmentSight } from "../index.ts";
import { environmentRowPlace } from "../row-place.ts";

// Every search of a view for a node is counted.
const searched = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../../../../runtime/environment-nodes/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../../runtime/environment-nodes/index.ts")>();
  const matchPreparedEnvironmentNode = (...args: Parameters<typeof actual.matchPreparedEnvironmentNode>): ReturnType<typeof actual.matchPreparedEnvironmentNode> => {
    searched.count += 1;
    return actual.matchPreparedEnvironmentNode(...args);
  };
  return { ...actual, matchPreparedEnvironmentNode };
});

const rules = environmentNodeRules(kioskEnvironment);
const names = environmentNames(kioskEnvironment);
const row = (at: number): EnvironmentNode => kioskNode(`row-${at}`, { role: "row", text: `Ticket ${at}`, path: `list/${at}` }, [], { children: [kioskNode(`add-${at}`, { role: "button", text: `Add ticket ${at}`, handle: `add-${at}`, path: `list/${at}/add` }, ["tap"])] });
const list = (rows: number, place = "one"): EnvironmentView => ({ settled: true, context: { place }, nodes: [kioskNode("list", { role: "list", text: "Tickets", path: "list" }, [], { children: Array.from({ length: rows }, (_, at) => row(at)) })] });
let seed = 5;
const random = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;

describe("a value's canonical text", () => {
  it("is one for equal values, however their keys are ordered and however deep they go", () => {
    expect(environmentCanonicalText({ b: [1, undefined, { d: null, c: "x" }], a: undefined })).toBe('{"b":[1,null,{"c":"x","d":null}]}');
    expect(environmentCanonicalText(undefined)).toBe("null");
    const deep = (leaf: string): unknown => {
      let value: unknown = { leaf };
      for (let level = 0; level < 10_000; level += 1) value = level % 2 === 0 ? [value] : { z: 1, a: value };
      return value;
    };
    expect(environmentCanonicalText(deep("x"))).toBe(environmentCanonicalText(deep("x")));
    expect(environmentCanonicalText(deep("x"))).not.toBe(environmentCanonicalText(deep("y")));
  });

  it("holds every key a value has of its own", () => {
    expect(environmentCanonicalText(JSON.parse('{"__proto__":1}'))).not.toBe(environmentCanonicalText({}));
  });
});

describe("a target's place in a list", () => {
  /** The rule as it is stated, every ancestor's children searched. */
  const stated = (view: EnvironmentView, target: EnvironmentNode): string | null => {
    const pathTo = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] | undefined => {
      for (const node of nodes) {
        const inside = node === target ? [] : pathTo(node.children ?? []);
        if (inside !== undefined) return [node, ...inside];
      }
      return undefined;
    };
    const id = (node: EnvironmentNode): string => JSON.stringify(rules.identity.idFrom.map((name) => environmentNodeIdentityValue(node, name) ?? null));
    const holds = (node: EnvironmentNode, depth: number): boolean => (depth === 0 ? id(node) === id(target) : (node.children ?? []).some((child) => holds(child, depth - 1)));
    const path = pathTo(view.nodes)!;
    for (let at = path.length - 2; at >= 0; at -= 1) {
      const depth = path.length - 1 - at;
      if ((path[at]!.children ?? []).some((child) => child !== path[at + 1] && holds(child, depth - 1))) return JSON.stringify({ depth, list: JSON.parse(id(path[at]!)) as unknown, part: JSON.parse(id(target)) as unknown });
    }
    return null;
  };
  const read = (text: string | null): string | null => {
    if (text === null) return null;
    const { depth, list: of, part } = JSON.parse(text) as { depth: number; list: string; part: string };
    return JSON.stringify({ depth, list: JSON.parse(of) as unknown, part: JSON.parse(part) as unknown });
  };

  it("is as its rule says, in views of every shape", () => {
    const node = (levels: number): EnvironmentNode => kioskNode(`r${random(1_000_000)}`, { role: ["row", "list", "button"][random(3)]!, text: ["Add", "Pay", "One"][random(3)]! }, [], levels === 0 ? {} : { children: Array.from({ length: random(4) }, () => node(levels - 1)) });
    let placed = 0;
    for (let round = 0; round < 300; round += 1) {
      const view: EnvironmentView = { settled: true, nodes: Array.from({ length: 1 + random(3) }, () => node(3)) };
      const sight = new EnvironmentSight(view);
      for (const target of environmentViewNodes(view)) {
        const place = read(environmentRowPlace(rules, sight, target));
        expect(place).toBe(stated(view, target));
        if (place !== null) placed += 1;
      }
    }
    expect(placed).toBeGreaterThan(300);
  });

  it("takes time in step with the list", () => {
    expect(environmentWorkGrowth((rows) => {
      const sight = new EnvironmentSight(list(rows));
      const targets = sight.nodes.filter((_, at) => at % 2 === 0);
      return () => { for (const target of targets) environmentRowPlace(rules, sight, target); };
    }, 200, 4_000)).toBeLessThan(4);
  });

  it("is found in a view thousands deep", () => {
    const view = deepEnvironmentView(900, (level) => kioskNode(`d-${level}`, { role: "group", text: `Level ${level}` }));
    const sight = new EnvironmentSight(view);
    let deepest = view.nodes[0]!;
    for (let level = 0; level < 12_000; level += 1) {
      while (deepest.children?.[0] !== undefined) deepest = deepest.children[0];
      deepest.children = [kioskNode(`e-${level}`, { role: "group", text: `More ${level}` })];
    }
    expect(environmentRowPlace(rules, sight, deepest)).toBeNull();
  });
});

describe("what a client showed", () => {
  const domain = environmentTraceStateDomain(kioskEnvironment, names);
  const sightOf = (view: EnvironmentView, over = domain): ClientGatewayTraceStateSight => over.sightOf!({ from: "answer", payload: { status: "succeeded", payload: { view } } })!;

  it("is one sight for as often as it showed the same view", () => {
    expect(sightOf(list(3))).toBe(sightOf(list(3)));
    expect(sightOf(list(3))).not.toBe(sightOf(list(3, "two")));
  });

  /** A tap on another row each time, each on a view of its own, then walked: how many searches of a view it took. */
  const searches = (count: number): { searched: number; answered: number } => {
    const own = environmentTraceStateDomain(kioskEnvironment, names);
    const sights = Array.from({ length: count + 1 }, (_, at) => sightOf(list(20, `at ${at}`), own));
    const calls: ClientGatewayTraceStateRecordedCall[] = Array.from({ length: count }, (_, at) => ({
      ordinal: at, sequence: at * 2 + 1, operation: readClientGatewayTraceOperation({ actionType: names.action("tap"), parameters: { target: `add-${at % 20}` } }), callId: null,
      answer: { status: "succeeded", payload: {} }, latencyMs: 5, redacted: false, before: sights[at]!, after: sights[at + 1]!
    }));
    searched.count = 0;
    const walk = new ClientGatewayTraceStateWalker(clientGatewayTraceStateRecording({ domain: own, calls }), own);
    const answered = calls.filter((call) => walk.answer({ ...call.operation }, call.before).status === "answered").length;
    return { searched: searched.count, answered };
  };

  it("is searched for a target as often a call however many calls there are", () => {
    const few = searches(20);
    const many = searches(100);
    expect(few.answered).toBe(20);
    expect(many.answered).toBe(100);
    expect(many.searched).toBeGreaterThan(0);
    expect(many.searched).toBeLessThan(100 * 8);
  });

  it("puts every two commands that are one call in one group", () => {
    const views = Array.from({ length: 6 }, (_, at) => list(4, `at ${at % 3}`));
    const commands = views.flatMap((view) => Array.from({ length: 4 }, (_, at) => ({ operation: readClientGatewayTraceOperation({ actionType: names.action(at === 3 ? "pay" : "tap"), parameters: { target: `add-${at % 4}`, ...(at === 3 ? { amount: 5 } : {}) } }), sight: sightOf(view) })));
    let same = 0;
    for (const one of commands) for (const other of commands) {
      if (!domain.sameCall!(one, { operation: other.operation, before: other.sight } as ClientGatewayTraceStateRecordedCall)) continue;
      same += 1;
      expect(domain.callGroup!(one)).toBe(domain.callGroup!(other));
    }
    expect(same).toBeGreaterThan(commands.length);
  });
});
