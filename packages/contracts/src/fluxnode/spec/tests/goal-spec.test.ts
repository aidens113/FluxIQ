import { describe, expect, it } from "vitest";
import type { GoalSpec } from "../../../connections/index.ts";
import { parseFluxNodeSpec, type FluxNodeSpecInput } from "../index.ts";

const BASE_SPEC: FluxNodeSpecInput = {
  name: "catalog.order-item",
  runtime: "synthetic-store",
  goal: "Order the cheapest available {item}.",
  start: "catalog-home",
  inputs: {
    type: "object",
    properties: {
      item: { type: "string" }
    },
    required: ["item"],
    additionalProperties: false
  },
  scope: { acts: [] },
  options: { reasoner: "symbolic" }
};

describe("parseFluxNodeSpec goalSpec support", () => {
  it("keeps goalSpec optional when omitted", () => {
    const parsed = parseFluxNodeSpec(BASE_SPEC);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.goalSpec).toBeUndefined();
    }
  });

  it("accepts a native achieve_facts goalSpec with constraints, select, verify, and inputBindings", () => {
    const goalSpec: GoalSpec = {
      id: "order-cheapest-item",
      kind: "achieve_facts",
      facts: [
        {
          atom: {
            predicate: "workflow_status",
            args: [{ kind: "literal", value: "completed" }]
          }
        }
      ],
      constraints: [
        {
          field: "available",
          operator: "eq",
          value: { kind: "literal", value: true }
        },
        {
          field: "item",
          operator: "matches_concept",
          value: { kind: "variable", name: "item" }
        }
      ],
      select: {
        targetVar: "item",
        orderBy: "price",
        direction: "asc",
        limit: 1
      },
      verify: [
        {
          atom: {
            predicate: "order_confirmed",
            args: [{ kind: "literal", value: true }]
          },
          expectedTruth: "true"
        }
      ],
      inputBindings: {
        item: "mug"
      }
    };

    const parsed = parseFluxNodeSpec({ ...BASE_SPEC, goalSpec });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.goalSpec).toEqual(goalSpec);
    }
  });

  it("accepts extract_data, sequence, and any_of goalSpec variants", () => {
    const extractGoal: GoalSpec = {
      id: "extract-directory",
      kind: "extract_data",
      fields: ["id", "label", "status"]
    };
    const sequenceGoal: GoalSpec = {
      id: "extract-then-triage",
      kind: "sequence",
      steps: [
        extractGoal,
        {
          kind: "any_of",
          alternatives: [
            {
              kind: "achieve_facts",
              facts: [
                {
                  atom: {
                    predicate: "node_attr",
                    args: [
                      { kind: "variable", name: "banner", valueType: "nodeId" },
                      { kind: "literal", value: "status" },
                      { kind: "literal", value: "triaged" }
                    ]
                  }
                }
              ]
            }
          ]
        }
      ]
    };

    const parsedExtract = parseFluxNodeSpec({ ...BASE_SPEC, goalSpec: extractGoal });
    expect(parsedExtract.ok).toBe(true);
    if (parsedExtract.ok) {
      expect(parsedExtract.value.goalSpec).toEqual(extractGoal);
    }

    const parsedSequence = parseFluxNodeSpec({ ...BASE_SPEC, goalSpec: sequenceGoal });
    expect(parsedSequence.ok).toBe(true);
    if (parsedSequence.ok) {
      expect(parsedSequence.value.goalSpec).toEqual(sequenceGoal);
    }
  });

  it("rejects invalid goalSpec shapes, empty clauses/fields, and unknown keys", () => {
    const badKind = parseFluxNodeSpec({
      ...BASE_SPEC,
      goalSpec: { kind: "unknown_kind", facts: [] }
    });
    expect(badKind.ok).toBe(false);
    if (!badKind.ok) {
      expect(badKind.issues.some((issue) => issue.path.startsWith("/goalSpec"))).toBe(true);
    }

    const emptyFacts = parseFluxNodeSpec({
      ...BASE_SPEC,
      goalSpec: { kind: "achieve_facts", facts: [] }
    });
    expect(emptyFacts.ok).toBe(false);
    if (!emptyFacts.ok) {
      expect(emptyFacts.issues.some((issue) => issue.path === "/goalSpec/facts")).toBe(true);
    }

    const emptyFields = parseFluxNodeSpec({
      ...BASE_SPEC,
      goalSpec: { kind: "extract_data", fields: [] }
    });
    expect(emptyFields.ok).toBe(false);
    if (!emptyFields.ok) {
      expect(emptyFields.issues.some((issue) => issue.path === "/goalSpec/fields")).toBe(true);
    }

    const extraKey = parseFluxNodeSpec({
      ...BASE_SPEC,
      goalSpec: {
        kind: "extract_data",
        fields: ["label"],
        unexpectedField: true
      }
    });
    expect(extraKey.ok).toBe(false);
    if (!extraKey.ok) {
      expect(extraKey.issues.some((issue) => issue.code === "unrecognized_keys")).toBe(true);
    }

    const badSelect = parseFluxNodeSpec({
      ...BASE_SPEC,
      goalSpec: {
        kind: "achieve_facts",
        facts: [{ atom: { predicate: "done", args: [{ kind: "literal", value: true }] } }],
        select: { targetVar: "item", direction: "sideways", limit: 0 }
      }
    });
    expect(badSelect.ok).toBe(false);
    if (!badSelect.ok) {
      expect(badSelect.issues.some((issue) => issue.path.startsWith("/goalSpec/select"))).toBe(true);
    }
  });
});
