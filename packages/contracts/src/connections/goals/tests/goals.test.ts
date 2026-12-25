import { describe, expect, it } from "vitest";
import {
  extractionPolicySchema,
  goalFilterExprSchema,
  goalSpecSchema,
  type ExtractionPolicy,
  type GoalFilterExpr,
  type GoalSpec
} from "../index.ts";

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

  it("parses recursive GoalFilterExpr with compound logic, targetFields, unit, and valueKind", () => {
    const filter: GoalFilterExpr = {
      kind: "and",
      exprs: [
        {
          kind: "or",
          exprs: [
            {
              kind: "predicate",
              field: "title",
              targetFields: ["title", "abstract"],
              operator: "contains",
              value: { kind: "literal", value: "agent" },
              valueKind: "text"
            },
            {
              kind: "predicate",
              field: "points",
              operator: "gte",
              value: { kind: "literal", value: 20 },
              unit: "point",
              valueKind: "number"
            }
          ]
        },
        {
          kind: "not",
          expr: {
            kind: "predicate",
            field: "duration",
            operator: "lt",
            value: { kind: "literal", value: 60 },
            unit: "second",
            valueKind: "duration"
          }
        },
        {
          kind: "predicate",
          field: "publishedAt",
          operator: "gte",
          value: { kind: "literal", value: "2026-01-01" },
          valueKind: "date"
        }
      ]
    };

    expect(goalFilterExprSchema.parse(filter)).toEqual(filter);
    expect(goalFilterExprSchema.safeParse({ kind: "and", exprs: [] }).success).toBe(false);
    expect(goalFilterExprSchema.safeParse({ kind: "or", exprs: [] }).success).toBe(false);
    expect(
      goalFilterExprSchema.safeParse({
        kind: "predicate",
        field: "points",
        operator: "gte",
        value: { kind: "literal", value: 5 },
        valueKind: "bogus"
      }).success
    ).toBe(false);
    expect(
      goalFilterExprSchema.safeParse({
        kind: "predicate",
        field: "points",
        operator: "gte",
        value: { kind: "literal", value: 5 },
        targetFields: []
      }).success
    ).toBe(false);
  });

  it("parses ExtractionPolicy with strict bounds and validation", () => {
    const policy: ExtractionPolicy = {
      batchLimit: 2,
      rowLimit: 200,
      dedupeBy: ["identifier", "title"],
      preserveOrder: true,
      optionalFields: ["comments", "language"],
      minFieldCoverage: 0.75,
      sourceHint: "primary results grid",
      sort: {
        field: "submittedDate",
        direction: "desc",
        applyInEnvironment: true
      }
    };
    expect(extractionPolicySchema.parse(policy)).toEqual(policy);
    expect(extractionPolicySchema.parse({ dedupeBy: "all" })).toEqual({ dedupeBy: "all" });
    expect(extractionPolicySchema.safeParse({ batchLimit: 0 }).success).toBe(false);
    expect(extractionPolicySchema.safeParse({ rowLimit: -1 }).success).toBe(false);
    expect(extractionPolicySchema.safeParse({ dedupeBy: [] }).success).toBe(false);
    expect(extractionPolicySchema.safeParse({ minFieldCoverage: 1.5 }).success).toBe(false);
    expect(extractionPolicySchema.safeParse({ minFieldCoverage: -0.1 }).success).toBe(false);
    expect(extractionPolicySchema.safeParse({ unknownField: true }).success).toBe(false);
  });

  it("parses extended extract_data, latched sequence, and for_each GoalSpec variants", () => {
    const goal: GoalSpec = {
      kind: "sequence",
      latchCompleted: true,
      steps: [
        {
          kind: "extract_data",
          fields: ["title", "points", "comments", "resourceRef"],
          filter: {
            kind: "and",
            exprs: [
              {
                kind: "predicate",
                field: "points",
                operator: "gte",
                value: { kind: "literal", value: 20 },
                valueKind: "number"
              },
              {
                kind: "predicate",
                field: "comments",
                operator: "gte",
                value: { kind: "literal", value: 5 },
                valueKind: "number"
              }
            ]
          },
          extraction: {
            batchLimit: 2,
            dedupeBy: "all",
            preserveOrder: true,
            optionalFields: ["comments"],
            minFieldCoverage: 0.8
          },
          constraints: [
            {
              field: "title",
              targetFields: ["title", "summary"],
              operator: "contains",
              value: { kind: "literal", value: "show" },
              valueKind: "text",
              unit: "token"
            }
          ]
        },
        {
          kind: "for_each",
          source: {
            kind: "extract_data",
            fields: ["title", "resourceRef"],
            extraction: { rowLimit: 10 }
          },
          limit: 5,
          returnToSource: true,
          itemGoal: {
            kind: "extract_data",
            fields: ["title", "summary", "duration"]
          }
        }
      ]
    };

    expect(goalSpecSchema.parse(goal)).toEqual(goal);
    expect(
      goalSpecSchema.safeParse({
        kind: "for_each",
        source: { kind: "achieve_facts", facts: [] },
        itemGoal: { kind: "extract_data", fields: ["title"] }
      }).success
    ).toBe(false);
    expect(
      goalSpecSchema.safeParse({
        kind: "for_each",
        source: { kind: "extract_data", fields: ["title"] },
        limit: 0,
        itemGoal: { kind: "extract_data", fields: ["title"] }
      }).success
    ).toBe(false);
  });

  it("rejects empty goal step or alternative lists", () => {
    expect(goalSpecSchema.safeParse({ kind: "sequence", steps: [] }).success).toBe(false);
    expect(goalSpecSchema.safeParse({ kind: "any_of", alternatives: [] }).success).toBe(false);
    expect(goalSpecSchema.safeParse({ kind: "achieve_facts", facts: [] }).success).toBe(false);
    expect(goalSpecSchema.safeParse({ kind: "extract_data", fields: [] }).success).toBe(false);
  });
});
