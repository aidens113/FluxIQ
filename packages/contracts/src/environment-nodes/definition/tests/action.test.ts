import { describe, expect, it } from "vitest";
import { z } from "zod";
import { environmentActionInputSchema, environmentActionNodeParams, environmentNodeId, EnvironmentDefinitionError, type EnvironmentAction } from "../index.ts";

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
    expect(code({ rows: z.array(environmentNodeId()) })).toBe("environment.unsupported_param");
    expect(code({ nested: z.object({ row: environmentNodeId() }) })).toBe("environment.unsupported_param");
  });
});
