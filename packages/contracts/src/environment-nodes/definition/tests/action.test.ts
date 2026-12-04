import { describe, expect, it } from "vitest";
import { z } from "zod";
import { environmentActionInputSchema, environmentActionNodeParams, environmentNodeId, environmentNodeParamSites, environmentParamAt, environmentParamsWith, EnvironmentDefinitionError, type EnvironmentAction } from "../index.ts";

const action = (shape: z.ZodRawShape): EnvironmentAction => ({ description: "Do it.", params: z.object(shape) });

describe("environmentNodeId", () => {
  it("is marked through optional and describe wrappers", () => {
    const found = environmentActionNodeParams(
      action({
        plain: environmentNodeId(),
        maybe: environmentNodeId().optional(),
        described: environmentNodeId().describe("the row to post"),
        both: environmentNodeId().describe("a row").optional(),
        text: z.string(),
        other: z.string().optional()
      })
    );
    expect(found).toEqual(["plain", "maybe", "described", "both"]);
  });

  it("is not a marker on a plain string", () => {
    expect(environmentActionNodeParams(action({ a: z.string().describe("an id shown in the current view") }))).toEqual([]);
  });
});

describe("environmentActionInputSchema", () => {
  it("describes a made-up ledger action", () => {
    const schema = environmentActionInputSchema(
      action({
        row: environmentNodeId(),
        amount: z.number().int().min(1),
        note: z.string().describe("A short memo").optional(),
        flag: z.boolean(),
        kind: z.enum(["credit", "debit"]),
        mode: z.literal("manual"),
        tags: z.array(z.string()),
        split: z.object({ share: z.number(), payee: z.string().optional() })
      })
    );
    expect(schema).toEqual({
      type: "object",
      properties: {
        row: { type: "string", description: "an id shown in the current view" },
        amount: { type: "integer", minimum: 1 },
        note: { type: "string", description: "A short memo" },
        flag: { type: "boolean" },
        kind: { type: "string", enum: ["credit", "debit"] },
        mode: { type: "string", const: "manual" },
        tags: { type: "array", items: { type: "string" } },
        split: {
          type: "object",
          properties: { share: { type: "number" }, payee: { type: "string" } },
          required: ["share"],
          additionalProperties: false
        }
      },
      required: ["row", "amount", "flag", "kind", "mode", "tags", "split"],
      additionalProperties: false
    });
  });

  it("refuses what a model tool cannot take", () => {
    const code = (shape: z.ZodRawShape) => {
      try {
        environmentActionInputSchema(action(shape));
      } catch (error) {
        expect(error).toBeInstanceOf(EnvironmentDefinitionError);
        return (error as Error).message.split(":")[0];
      }
      return "none";
    };
    expect(code({ when: z.date() })).toBe("environment.unsupported_param");
    expect(code({ either: z.union([z.string(), z.number()]) })).toBe("environment.unsupported_param");
    expect(code({ "split.by": z.object({ row: environmentNodeId() }) })).toBe("environment.unsupported_param");
    expect(code({ "split.by": z.string() })).toBe("none");
    expect(code({ split: z.object({ "*": environmentNodeId() }) })).toBe("environment.unsupported_param");
  });

  it("offers a node id below the top level as it offers one at the top", () => {
    const schema = environmentActionInputSchema(action({
      list: environmentNodeId(),
      columns: z.array(z.object({ name: z.string(), node: environmentNodeId() })),
      control: z.object({ node: environmentNodeId().optional() }).optional(),
      rows: z.array(environmentNodeId())
    }));
    expect(schema.required).toEqual(["list", "columns", "rows"]);
    const id = { type: "string", description: "an id shown in the current view" };
    expect(schema.properties).toEqual({
      list: id,
      columns: { type: "array", items: { type: "object", properties: { name: { type: "string" }, node: id }, required: ["name", "node"], additionalProperties: false } },
      control: { type: "object", properties: { node: id }, required: [], additionalProperties: false },
      rows: { type: "array", items: id }
    });
  });
});

describe("node ids below the top level", () => {
  const read = action({
    list: environmentNodeId(),
    columns: z.array(z.object({ name: z.string(), node: environmentNodeId() }).describe("one column")).optional(),
    next: z.object({ control: environmentNodeId() }).optional(),
    rows: z.array(environmentNodeId()).optional(),
    note: z.string().optional()
  });

  it("are declared by their path, a list's items as *", () => {
    expect(environmentActionNodeParams(read)).toEqual(["list", "columns.*.node", "next.control", "rows.*"]);
  });

  it("are found where a call's parameters hold them, in declared order", () => {
    expect(environmentNodeParamSites(read, { rows: ["n4", "n5"], list: "n1", columns: [{ name: "a", node: "n2" }, { name: "b" }, { name: "c", node: "n3" }], note: "x" })).toEqual([
      { path: "list", value: "n1" }, { path: "columns.0.node", value: "n2" }, { path: "columns.2.node", value: "n3" }, { path: "rows.0", value: "n4" }, { path: "rows.1", value: "n5" }
    ]);
    expect(environmentNodeParamSites(read, {})).toEqual([]);
  });

  it("are stopped short, and named where they stop, when something else stands above them", () => {
    const bound = { $state: { path: "item.columns" } };
    expect(environmentNodeParamSites(read, { columns: bound, next: "n9" })).toEqual([{ path: "columns", value: bound, above: true }, { path: "next", value: "n9", above: true }]);
    expect(environmentNodeParamSites(read, { next: bound })).toEqual([{ path: "next", value: bound, above: true }]);
    expect(environmentNodeParamSites(read, { next: {} })).toEqual([]);
    expect(environmentNodeParamSites(read, { columns: [bound] })).toEqual([{ path: "columns.0", value: bound, above: true }]);
  });

  it("are read and replaced by path, leaving the call as it was", () => {
    const params = { list: "n1", columns: [{ name: "a", node: "n2" }, { name: "b", node: "n3" }] };
    expect(environmentParamAt(params, "columns.1.node")).toBe("n3");
    expect(environmentParamAt(params, "columns.7.node")).toBeUndefined();
    expect(environmentParamAt(params, "list.length")).toBeUndefined();
    expect(environmentParamAt(params, "columns.length")).toBeUndefined();
    const replaced = environmentParamsWith(params, { list: "r-1", "columns.1.node": "r-3", "columns.0.node": undefined });
    expect(replaced).toEqual({ list: "r-1", columns: [{ name: "a" }, { name: "b", node: "r-3" }] });
    expect(params).toEqual({ list: "n1", columns: [{ name: "a", node: "n2" }, { name: "b", node: "n3" }] });
  });
});
