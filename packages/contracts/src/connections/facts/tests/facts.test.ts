import { describe, expect, it } from "vitest";
import { factAtomSchema, factTermSchema, knowledgeFactSchema } from "../index.ts";

describe("facts contracts", () => {
  it("parses literal, nodeId, and variable FactTerms", () => {
    expect(factTermSchema.parse({ kind: "literal", value: "drinkware" })).toEqual({
      kind: "literal",
      value: "drinkware"
    });
    expect(factTermSchema.parse({ kind: "nodeId", nodeId: "n42" })).toEqual({
      kind: "nodeId",
      nodeId: "n42"
    });
    expect(factTermSchema.parse({ kind: "variable", name: "item", valueType: "node" })).toEqual({
      kind: "variable",
      name: "item",
      valueType: "node"
    });
    expect(factTermSchema.safeParse({ kind: "nodeId", nodeId: "" }).success).toBe(false);
  });

  it("parses timeless KnowledgeFacts and FactAtoms", () => {
    const atom = factAtomSchema.parse({
      predicate: "is_a",
      args: [
        { kind: "literal", value: "mug" },
        { kind: "literal", value: "drinkware" }
      ]
    });
    expect(atom.args).toHaveLength(2);

    const fact = knowledgeFactSchema.parse({
      id: "fact.taxonomy.mug_is_drinkware",
      predicate: "is_a",
      args: atom.args,
      layer: "l1_global",
      evidenceGrade: "promoted",
      source: "schema.org",
      license: "Apache-2.0"
    });
    expect(fact.id).toBe("fact.taxonomy.mug_is_drinkware");

    expect(
      knowledgeFactSchema.safeParse({
        ...fact,
        args: []
      }).success
    ).toBe(false);
  });

  it("supports optional K3 truth on KnowledgeFact while preserving default-omitted facts", () => {
    const baseFact = {
      id: "fact.policy.can_archive",
      predicate: "allows_transition",
      args: [{ kind: "literal", value: "archive_record" }],
      layer: "l1_global",
      evidenceGrade: "promoted"
    } as const;

    const omitted = knowledgeFactSchema.parse(baseFact);
    expect(omitted.truth).toBeUndefined();

    for (const truth of ["true", "false", "unknown"] as const) {
      const parsed = knowledgeFactSchema.parse({ ...baseFact, truth });
      expect(parsed.truth).toBe(truth);
    }

    expect(
      knowledgeFactSchema.safeParse({
        ...baseFact,
        truth: "maybe"
      }).success
    ).toBe(false);
  });
});
