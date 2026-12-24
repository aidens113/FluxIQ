import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  knowledgePackSchema,
  serializeCanonicalJson,
  type KnowledgePack
} from "../index.ts";

const provenance = {
  supportCount: 2,
  distinctContextCount: 1,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 1,
  recencyMs: 1000,
  linguisticMatchStrength: 1,
  supportIds: ["obs-1"],
  logicalCounterexampleIds: []
};

function createSamplePack(): KnowledgePack {
  return knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.global-seed",
    version: "0.1.0",
    name: "Seed Global Knowledge Pack",
    layer: "l1_global",
    license: "Apache-2.0",
    facts: [
      {
        id: "fact-b",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "mug" },
          { kind: "literal", value: "drinkware" }
        ],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "fact-a",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "drinkware" },
          { kind: "literal", value: "product" }
        ],
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ],
    lexicon: [
      {
        id: "lex-confirm",
        concept: "confirm_action",
        surfaceForms: ["confirm", "continue"],
        polarity: "positive",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis"
      }
    ],
    rules: [
      {
        kind: "fact",
        id: "rule-1",
        stratum: 0,
        layer: "l1_global",
        evidenceGrade: "validated",
        provenance,
        when: [],
        assert: {
          predicate: "ready",
          args: [{ kind: "literal", value: true }]
        }
      }
    ],
    metadata: { bKey: 2, aKey: 1 }
  });
}

describe("KnowledgePack and canonical SHA-256 digest", () => {
  it("serializes objects deterministically with sorted keys and omitted undefined fields", () => {
    expect(serializeCanonicalJson({ z: 1, a: undefined, b: { d: true, c: null } })).toBe(
      '{"b":{"c":null,"d":true},"z":1}'
    );
    expect(() => serializeCanonicalJson(Number.NaN)).toThrow(TypeError);
  });

  it("computes a stable 64-char lowercase hex SHA-256 digest invariant to key and collection order", () => {
    const packA = createSamplePack();
    const digestA = computeKnowledgePackDigest(packA);
    expect(digestA).toMatch(/^[a-f0-9]{64}$/);

    // Reverse top-level facts order and object property order in metadata.
    const packB: KnowledgePack = {
      ...packA,
      facts: [...packA.facts].reverse(),
      metadata: { aKey: 1, bKey: 2 },
      digest: digestA
    };
    const digestB = computeKnowledgePackDigest(packB);
    expect(digestB).toBe(digestA);
    expect(knowledgePackSchema.parse(packB).digest).toBe(digestA);
  });

  it("changes digest when pack content or predicate argument order changes", () => {
    const pack = createSamplePack();
    const baseDigest = computeKnowledgePackDigest(pack);

    const swappedArgsPack: KnowledgePack = {
      ...pack,
      facts: pack.facts.map((fact) =>
        fact.id === "fact-b" ? { ...fact, args: [...fact.args].reverse() } : fact
      )
    };
    expect(computeKnowledgePackDigest(swappedArgsPack)).not.toBe(baseDigest);

    const renamedVersionPack: KnowledgePack = { ...pack, version: "0.1.1" };
    expect(computeKnowledgePackDigest(renamedVersionPack)).not.toBe(baseDigest);
  });
});
