import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type KnowledgeFact,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import {
  BinaryBufferReader,
  BinaryBufferWriter,
  KNOWLEDGE_PACK_BINARY_MAGIC,
  KNOWLEDGE_PACK_BINARY_VERSION,
  createSymbolInterner,
  createSymbolTable,
  decodeFactBinary,
  decodeKnowledgePackBinary,
  decodeLexiconBinary,
  decodeRuleBinary,
  encodeFactBinary,
  encodeKnowledgePackBinary,
  encodeLexiconBinary,
  encodeRuleBinary
} from "../index.ts";

function containsRawJsonDelimiters(bytes: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(bytes);
  return (
    text.includes('{"') ||
    text.includes('":') ||
    text.includes('"}') ||
    text.includes('["') ||
    text.includes('"]')
  );
}

describe("connections binary-codec", () => {
  it("round-trips primitive buffer values, varints, floats, and tagged JsonValues losslessly", () => {
    const writer = new BinaryBufferWriter();
    const interner = createSymbolInterner();

    writer.writeVarUint(0);
    writer.writeVarUint(127);
    writer.writeVarUint(128);
    writer.writeVarUint(65535);
    writer.writeVarUint(0xffffffff);
    writer.writeFloat64(-12345.6789);
    writer.writeFloat64(0);
    writer.writeFloat64(1735000000123);
    writer.writeBool(true);
    writer.writeBool(false);
    writer.writeString("hello-unicode-\u00e9-\u2603");
    writer.writeJsonValue(
      {
        empty: null,
        flag: true,
        off: false,
        count: 42,
        negative: -3.5,
        nested: [1, "alpha", { beta: [false, null, "alpha"] }]
      },
      interner
    );

    const bytes = writer.toUint8Array();
    const table = createSymbolTable(interner.symbols());
    const reader = new BinaryBufferReader(bytes);

    expect(reader.readVarUint()).toBe(0);
    expect(reader.readVarUint()).toBe(127);
    expect(reader.readVarUint()).toBe(128);
    expect(reader.readVarUint()).toBe(65535);
    expect(reader.readVarUint()).toBe(0xffffffff);
    expect(reader.readFloat64()).toBe(-12345.6789);
    expect(reader.readFloat64()).toBe(0);
    expect(reader.readFloat64()).toBe(1735000000123);
    expect(reader.readBool()).toBe(true);
    expect(reader.readBool()).toBe(false);
    expect(reader.readString()).toBe("hello-unicode-\u00e9-\u2603");
    expect(reader.readJsonValue(table)).toEqual({
      empty: null,
      flag: true,
      off: false,
      count: 42,
      negative: -3.5,
      nested: [1, "alpha", { beta: [false, null, "alpha"] }]
    });
    expect(reader.remaining).toBe(0);
  });

  it("round-trips FLUXIQ_GLOBAL_MODEL_V1 losslessly (facts, lexicon, rules, and full FXB1 pack)", () => {
    const encodedPack = encodeKnowledgePackBinary(FLUXIQ_GLOBAL_MODEL_V1);

    // Check magic header "FXB1" and version 1
    expect(encodedPack.subarray(0, 4)).toEqual(KNOWLEDGE_PACK_BINARY_MAGIC);
    expect(encodedPack[4]).toBe(KNOWLEDGE_PACK_BINARY_VERSION);

    const decodedPack = decodeKnowledgePackBinary(encodedPack);
    expect(decodedPack).toEqual(FLUXIQ_GLOBAL_MODEL_V1);

    // Binary pack must be dramatically smaller than canonical/pretty JSON
    const compactJsonBytes = new TextEncoder().encode(JSON.stringify(FLUXIQ_GLOBAL_MODEL_V1)).byteLength;
    expect(encodedPack.byteLength).toBeLessThan(compactJsonBytes * 0.5);

    // Round-trip every fact, lexicon entry, and rule using both shared interner and standalone mode
    const sharedInterner = createSymbolInterner();
    const encodedFacts = FLUXIQ_GLOBAL_MODEL_V1.facts.map((fact) =>
      encodeFactBinary(fact, sharedInterner)
    );
    const encodedLexicon = FLUXIQ_GLOBAL_MODEL_V1.lexicon.map((entry) =>
      encodeLexiconBinary(entry, sharedInterner)
    );
    const encodedRules = FLUXIQ_GLOBAL_MODEL_V1.rules.map((rule) =>
      encodeRuleBinary(rule, sharedInterner)
    );
    const sharedTable = createSymbolTable(sharedInterner.symbols());

    for (let index = 0; index < FLUXIQ_GLOBAL_MODEL_V1.facts.length; index += 1) {
      const original = FLUXIQ_GLOBAL_MODEL_V1.facts[index];
      const payload = encodedFacts[index];
      expect(original).toBeDefined();
      expect(payload).toBeDefined();
      if (original === undefined || payload === undefined) continue;

      expect(containsRawJsonDelimiters(payload)).toBe(false);
      expect(decodeFactBinary(payload, sharedTable)).toEqual(original);

      const standalone = encodeFactBinary(original);
      expect(containsRawJsonDelimiters(standalone)).toBe(false);
      expect(decodeFactBinary(standalone)).toEqual(original);
    }

    for (let index = 0; index < FLUXIQ_GLOBAL_MODEL_V1.lexicon.length; index += 1) {
      const original = FLUXIQ_GLOBAL_MODEL_V1.lexicon[index];
      const payload = encodedLexicon[index];
      expect(original).toBeDefined();
      expect(payload).toBeDefined();
      if (original === undefined || payload === undefined) continue;

      expect(containsRawJsonDelimiters(payload)).toBe(false);
      expect(decodeLexiconBinary(payload, sharedTable)).toEqual(original);
      expect(decodeLexiconBinary(encodeLexiconBinary(original))).toEqual(original);
    }

    for (let index = 0; index < FLUXIQ_GLOBAL_MODEL_V1.rules.length; index += 1) {
      const original = FLUXIQ_GLOBAL_MODEL_V1.rules[index];
      const payload = encodedRules[index];
      expect(original).toBeDefined();
      expect(payload).toBeDefined();
      if (original === undefined || payload === undefined) continue;

      expect(containsRawJsonDelimiters(payload)).toBe(false);
      expect(decodeRuleBinary(payload, sharedTable)).toEqual(original);

      const standalone = encodeRuleBinary(original);
      expect(containsRawJsonDelimiters(standalone)).toBe(false);
      expect(decodeRuleBinary(standalone)).toEqual(original);
    }
  });

  it("round-trips TransitionRule (all 6 expectations), MethodRule, and optional fields losslessly", () => {
    const provenance = {
      supportCount: 12,
      distinctContextCount: 4,
      logicalCounterexampleCount: 1,
      environmentFaultCount: 2,
      specificity: 3.25,
      recencyMs: 1735000012345,
      linguisticMatchStrength: 0.875,
      supportIds: ["obs_1", "obs_2"],
      logicalCounterexampleIds: ["cx_1"],
      source: "offline-trainer",
      updatedAtMs: 1735000019999
    };

    const transitionRule: ConnectionRule = {
      kind: "transition",
      id: "rule.transition.complete",
      name: "Complete Task",
      description: "Exercises every transition expectation variant",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance,
      when: [
        {
          atom: {
            predicate: "phrase_concept",
            args: [
              { kind: "variable", name: "target", valueType: "node" },
              { kind: "literal", value: "confirm" }
            ]
          },
          expectedTruth: "true"
        },
        {
          atom: {
            predicate: "node_state",
            args: [{ kind: "nodeId", nodeId: "n_7" }, { kind: "literal", value: "disabled" }]
          },
          expectedTruth: "false"
        }
      ],
      do: {
        action: "activate",
        target: { kind: "variable", name: "target" },
        params: {
          mode: { kind: "literal", value: "primary" },
          retries: { kind: "literal", value: 0 }
        }
      },
      expect: [
        {
          kind: "fact",
          atom: { predicate: "task_state", args: [{ kind: "literal", value: "done" }] },
          truth: "true"
        },
        {
          kind: "node_added",
          nodeVar: "receipt",
          nodePattern: {
            predicate: "node_role",
            args: [{ kind: "variable", name: "receipt" }, { kind: "literal", value: "status" }]
          }
        },
        {
          kind: "node_removed",
          target: { kind: "variable", name: "target" }
        },
        {
          kind: "attr_changed",
          target: { kind: "variable", name: "target" },
          attribute: "busy",
          expectedValue: { kind: "literal", value: true }
        },
        {
          kind: "context_changed",
          field: "route",
          expectedValue: { kind: "literal", value: "summary" }
        },
        {
          kind: "data_returned",
          key: "confirmationId",
          valueVar: "cid"
        }
      ],
      safety: "reversible",
      enabled: false
    };

    const methodRule: ConnectionRule = {
      kind: "method",
      id: "rule.method.chunk",
      layer: "l2_5_workspace",
      evidenceGrade: "promoted",
      provenance: {
        supportCount: 5,
        distinctContextCount: 3,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 2,
        recencyMs: 1735000050000,
        linguisticMatchStrength: 1,
        supportIds: ["obs_9"],
        logicalCounterexampleIds: []
      },
      goal: {
        predicate: "acquire_item",
        args: [{ kind: "variable", name: "item" }]
      },
      when: [
        {
          atom: {
            predicate: "item_available",
            args: [{ kind: "variable", name: "item" }]
          }
        }
      ],
      steps: [
        {
          kind: "subgoal",
          goal: { predicate: "select_item", args: [{ kind: "variable", name: "item" }] },
          bindings: { preferred: { kind: "literal", value: true } }
        },
        {
          kind: "action",
          action: { action: "activate", target: { kind: "variable", name: "item" } },
          ruleId: "rule.transition.complete"
        }
      ],
      verify: [
        {
          atom: { predicate: "item_acquired", args: [{ kind: "variable", name: "item" }] },
          expectedTruth: "true"
        }
      ],
      lineage: {
        derivedFromRules: ["rule.transition.complete"],
        derivedFromObservationIds: ["obs_1", "obs_2"],
        compiledFlowId: "flow_123",
        createdAtMs: 1735000040000
      },
      enabled: true
    };

    const customFact: KnowledgeFact = {
      id: "fact.meta",
      predicate: "has_property",
      args: [
        { kind: "literal", value: "item" },
        { kind: "literal", value: "price" }
      ],
      layer: "l2_environment",
      evidenceGrade: "corroborated",
      source: "custom",
      license: "Apache-2.0",
      metadata: {
        score: 0.95,
        tags: ["commerce", "numeric"],
        nested: { verified: true, note: null }
      }
    };

    const customLexicon: ConceptLexiconEntry = {
      id: "lex.custom",
      concept: "confirm",
      surfaceForms: ["confirm", "accept"],
      polarity: "positive",
      partOfSpeech: "verb",
      layer: "l2_environment",
      evidenceGrade: "validated",
      matchWeight: 0.9,
      negatesConcepts: ["cancel"],
      synonyms: ["approve", "ok"],
      source: "custom",
      license: "CC-BY-4.0"
    };

    const basePack: Omit<KnowledgePack, "digest"> = {
      schemaVersion: "1.0.0",
      id: "pack.custom.test",
      version: "1.2.3",
      name: "Custom Test Pack",
      description: "Full feature coverage",
      layer: "l2_environment",
      environmentId: "env.synthetic",
      license: "Apache-2.0",
      createdAtMs: 1735000000000,
      dependsOn: ["fluxiq.global-model.v1"],
      facts: [customFact],
      lexicon: [customLexicon],
      rules: [transitionRule, methodRule],
      metadata: { origin: "unit-test", count: 2 }
    };
    const packWithDigest: KnowledgePack = {
      ...basePack,
      digest: computeKnowledgePackDigest(basePack)
    };

    const encodedWithDigest = encodeKnowledgePackBinary(packWithDigest);
    expect(decodeKnowledgePackBinary(encodedWithDigest)).toEqual(packWithDigest);

    // Also verify packs without an explicit digest round-trip cleanly without adding `digest`
    const encodedWithoutDigest = encodeKnowledgePackBinary(basePack);
    expect(decodeKnowledgePackBinary(encodedWithoutDigest)).toEqual(basePack);

    // Tampering with a single byte must fail SHA-256 verification or framing
    const tampered = encodedWithDigest.slice();
    const lastIndex = tampered.byteLength - 1;
    const prevByte = tampered[lastIndex] ?? 0;
    tampered[lastIndex] = prevByte ^ 0xff;
    expect(() => decodeKnowledgePackBinary(tampered)).toThrow();

    // Decoding a fact payload as a rule must fail with record_kind_mismatch
    const factBytes = encodeFactBinary(customFact);
    expect(() => decodeRuleBinary(factBytes)).toThrow(/record_kind_mismatch/);
  });
});
