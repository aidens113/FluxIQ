import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  environmentNodeAttributesSchema,
  environmentNodeIdentitySchema,
  environmentNodeSchema,
  environmentViewSchema,
  type EnvironmentNode,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity,
  type EnvironmentView
} from "../index.ts";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const identityTypesMatch: Equal<z.infer<typeof environmentNodeIdentitySchema>, EnvironmentNodeIdentity> = true;
const viewTypesMatch: Equal<z.infer<typeof environmentViewSchema>, EnvironmentView> = true;
const nodeTypesMatch: Equal<z.infer<typeof environmentNodeSchema>, EnvironmentNode> = true;
const attributesTypesMatch: Equal<z.infer<typeof environmentNodeAttributesSchema>, EnvironmentNodeAttributes> = true;

describe("environment node schemas", () => {
  it("keeps inferred types equal to the written types", () => {
    expect([identityTypesMatch, viewTypesMatch, nodeTypesMatch, attributesTypesMatch]).toEqual([true, true, true, true]);
  });

  it("accepts a nested view", () => {
    const view = {
      settled: true,
      context: { panel: "kitchen" },
      nodes: [
        {
          ref: "r1",
          attributes: { path: "a/b", tags: ["x", "y"], pairs: { k: "v" }, area: { x: 0, y: 0, width: 4, height: 2 }, count: 3, on: true },
          actions: ["open"],
          children: [{ ref: "r2", attributes: { label: "Ledger", pin: "1234" }, secret: ["pin"] }]
        }
      ]
    };
    expect(environmentViewSchema.parse(view)).toEqual(view);
  });

  it("refuses a node without attributes and a boolean secret", () => {
    expect(environmentNodeSchema.safeParse({ ref: "r1" }).success).toBe(false);
    expect(environmentNodeSchema.safeParse({ ref: "r1", attributes: {}, secret: true }).success).toBe(false);
  });

  it("accepts and refuses identity declarations", () => {
    const ok = (identity: object) => environmentNodeIdentitySchema.safeParse(identity).success;
    expect(ok({ idFrom: ["label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 })).toBe(true);
    expect(ok({ idFrom: ["label"], sameNodeAt: 1.1 })).toBe(false);
    expect(ok({ idFrom: ["label"], ambiguousWithin: -0.1 })).toBe(false);
    expect(ok({ sameNodeAt: 0.5 })).toBe(false);
  });

  it("accepts and refuses attribute declarations", () => {
    const ok = (attributes: object) => environmentNodeAttributesSchema.safeParse(attributes).success;
    expect(ok({ label: { weight: 3, compare: "text", showToModel: true, modelFormat: "quoted" }, area: {} })).toBe(true);
    expect(ok({ hidden: { weight: 3, showToModel: false } })).toBe(true);
    expect(ok({ label: { weight: -1 } })).toBe(false);
    expect(ok({ label: { compare: "fuzzy" } })).toBe(false);
    expect(ok({ label: { modelFormat: "bare" } })).toBe(false);
  });

  it("accepts the flag model format", () => {
    expect(environmentNodeAttributesSchema.safeParse({ checked: { showToModel: true, modelFormat: "flag" } }).success).toBe(true);
  });

  it("accepts the node model format, and refuses a weight on it", () => {
    const ok = (declaration: object) => environmentNodeAttributesSchema.safeParse({ coveredBy: declaration }).success;
    expect(ok({ showToModel: true, modelFormat: "node" })).toBe(true);
    expect(ok({ showToModel: true, modelFormat: "node", weight: 0 })).toBe(true);
    expect(ok({ showToModel: true, modelFormat: "node", weight: 2 })).toBe(false);
  });

  it("reads nodes nested however deep, and names the first that is not a node by its place", () => {
    const chain = (depth: number, deepest: object): unknown => {
      let node: object = { ref: "deepest", ...deepest };
      for (let level = 1; level < depth; level += 1) node = { ref: `n${level}`, attributes: {}, children: [node] };
      return node;
    };
    const view = { settled: true, nodes: [chain(10_000, { attributes: { label: "Ledger" } })] };
    const read = environmentViewSchema.parse(view);
    let levels = 0;
    let at: EnvironmentNode | undefined = read.nodes[0];
    let deepest: EnvironmentNode | undefined;
    for (; at !== undefined; at = at.children?.[0]) {
      levels += 1;
      deepest = at;
    }
    expect(levels).toBe(10_000);
    expect(deepest).toEqual({ ref: "deepest", attributes: { label: "Ledger" } });
    const refused = environmentViewSchema.safeParse({ settled: true, nodes: [chain(4, {})] });
    expect(refused.error?.issues.map((issue) => issue.path.join("."))).toEqual(["nodes.0.children.0.children.0.children.0.attributes"]);
  });

  it("drops what a node does not declare at every depth, and refuses a node that holds itself", () => {
    const read = environmentNodeSchema.parse({ ref: "a", attributes: {}, extra: 1, children: [{ ref: "b", attributes: {}, extra: 2, children: [] }, { ref: "c", attributes: {} }] });
    expect(read).toEqual({ ref: "a", attributes: {}, children: [{ ref: "b", attributes: {}, children: [] }, { ref: "c", attributes: {} }] });
    const looping: EnvironmentNode = { ref: "a", attributes: {}, children: [] };
    looping.children!.push({ ref: "b", attributes: {}, children: [looping] });
    expect(environmentNodeSchema.safeParse(looping).success).toBe(false);
    const shared: EnvironmentNode = { ref: "s", attributes: {} };
    expect(environmentNodeSchema.safeParse({ ref: "a", attributes: {}, children: [shared, shared] }).success).toBe(true);
  });

  it("accepts a node marked hidden and refuses any other hidden value", () => {
    const node = { ref: "r1", attributes: { label: "Offers" }, hidden: true, children: [{ ref: "r2", attributes: { label: "Claim" }, actions: ["open"] }] };
    expect(environmentNodeSchema.parse(node)).toEqual(node);
    expect(environmentNodeSchema.safeParse({ ref: "r1", attributes: {}, hidden: false }).success).toBe(false);
    expect(environmentNodeSchema.safeParse({ ref: "r1", attributes: {}, hidden: "yes" }).success).toBe(false);
  });
});
