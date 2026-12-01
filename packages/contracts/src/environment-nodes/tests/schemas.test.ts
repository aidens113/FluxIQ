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
    expect(ok({ label: { weight: -1 } })).toBe(false);
    expect(ok({ label: { compare: "fuzzy" } })).toBe(false);
    expect(ok({ label: { modelFormat: "bare" } })).toBe(false);
  });
});
