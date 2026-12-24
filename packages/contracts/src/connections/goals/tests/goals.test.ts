import { describe, expect, it } from "vitest";
import { goalSpecSchema, type GoalSpec } from "../index.ts";

describe("goals contracts", () => {
  it("parses achieve_facts, extract_data, sequence, and any_of goals recursively", () => {
    const goal: GoalSpec = {
      kind: "sequence",
      id: "goal.purchase_drinkware",
      sourceTextHash: "abc123",
      inputBindings: { maxPrice: 20, currency: "USD" },
      steps: [
        {
          kind: "any_of",
          alternatives: [
            {
              kind: "achieve_facts",
              constraints: [
                {
                  field: "price",
                  operator: "lte",
                  value: { kind: "literal", value: 20 }
                }
              ],
              select: {
                targetVar: "item",
                orderBy: "price",
                direction: "asc",
                limit: 1
              },
              facts: [
                {
                  atom: {
                    predicate: "in_basket",
                    args: [{ kind: "variable", name: "item" }]
                  },
                  expectedTruth: "true"
                }
              ],
              verify: [
                {
                  atom: {
                    predicate: "basket_non_empty",
                    args: [{ kind: "literal", value: true }]
                  }
                }
              ]
            }
          ]
        },
        {
          kind: "extract_data",
          fields: ["orderNumber", "totalAmount"],
          fromPattern: {
            predicate: "receipt_summary",
            args: [{ kind: "variable", name: "receipt" }]
          }
        }
      ]
    };

    const parsed = goalSpecSchema.parse(goal);
    expect(parsed.kind).toBe("sequence");
    if (parsed.kind === "sequence") {
      expect(parsed.steps).toHaveLength(2);
    }
  });

  it("rejects empty goal step or alternative lists", () => {
    expect(goalSpecSchema.safeParse({ kind: "sequence", steps: [] }).success).toBe(false);
    expect(goalSpecSchema.safeParse({ kind: "any_of", alternatives: [] }).success).toBe(false);
    expect(goalSpecSchema.safeParse({ kind: "achieve_facts", facts: [] }).success).toBe(false);
    expect(goalSpecSchema.safeParse({ kind: "extract_data", fields: [] }).success).toBe(false);
  });
});
