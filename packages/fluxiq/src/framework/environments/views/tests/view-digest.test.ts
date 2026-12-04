// A view's digest says what the view holds: the same for the view a client wrote and the one Core keeps of it, whatever
// order its members came in, and another as soon as anything it holds is another.
import { describe, expect, it } from "vitest";
import { environmentViewSchema, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewDigest } from "../index.ts";

const node = (over: Partial<EnvironmentNode> = {}): EnvironmentNode => ({
  ref: "r-1", attributes: { role: "row", text: "Night ferry", place: { x: 1, y: 2, width: 30, height: 40 } }, actions: ["tap"], children: [{ ref: "r-2", attributes: { text: "Deck" } }], ...over
});
const view = (over: Partial<EnvironmentView> = {}): EnvironmentView => ({ nodes: [node()], settled: true, context: { screen: "list", clock: "9:00" }, ...over });

describe("a view's digest", () => {
  it("is the same for a view as its client wrote it and as Core reads it", () => {
    const written = {
      context: { clock: "9:00", screen: "list" }, settled: true, made: "by the client",
      nodes: [{ children: [{ attributes: { text: "Deck" }, ref: "r-2", children: [] }], actions: ["tap"], attributes: { place: { height: 40, width: 30, y: 2, x: 1 }, text: "Night ferry", role: "row" }, ref: "r-1", made: "by the client" }]
    } as unknown as EnvironmentView;
    expect(environmentViewDigest(written)).toBe(environmentViewDigest(view()));
    expect(environmentViewDigest(environmentViewSchema.parse(written) as EnvironmentView)).toBe(environmentViewDigest(view()));
  });

  it("is the same whatever a secret attribute held", () => {
    const secret = (pin: string) => view({ nodes: [node({ attributes: { role: "field", pin }, secret: ["pin"] })] });
    expect(environmentViewDigest(secret("4417"))).toBe(environmentViewDigest(secret("9023")));
  });

  it.each<[string, EnvironmentView]>([
    ["an attribute's value", view({ nodes: [node({ attributes: { role: "row", text: "Day ferry", place: { x: 1, y: 2, width: 30, height: 40 } } })] })],
    ["a value inside an attribute", view({ nodes: [node({ attributes: { role: "row", text: "Night ferry", place: { x: 1, y: 2, width: 30, height: 41 } } })] })],
    ["a node's ref", view({ nodes: [node({ ref: "r-9" })] })],
    ["a node's actions", view({ nodes: [node({ actions: ["tap", "hold"] })] })],
    ["what a node withholds", view({ nodes: [node({ secret: ["pin"] })] })],
    ["that a node is hidden", view({ nodes: [node({ hidden: true })] })],
    ["where a node stands in the tree", view({ nodes: [node({ children: [] }), { ref: "r-2", attributes: { text: "Deck" } }] })],
    ["the order of its nodes", view({ nodes: [{ ref: "r-2", attributes: { text: "Deck" } }, node({ children: [] })] })],
    ["that it settled", view({ settled: false })],
    ["a fact of the whole view", view({ context: { screen: "list", clock: "9:01" } })]
  ])("is another when %s is", (_name, other) => {
    expect(environmentViewDigest(other)).not.toBe(environmentViewDigest(view()));
  });

  it("tells a list from a record with the same members", () => {
    const of = (value: EnvironmentNode["attributes"][string]) => environmentViewDigest(view({ nodes: [node({ attributes: { tags: value } })] }));
    expect(new Set([of(["a", "b"]), of({ a: "b" }), of({ 0: "a", 1: "b" }), of("a,b")]).size).toBe(4);
  });
});
