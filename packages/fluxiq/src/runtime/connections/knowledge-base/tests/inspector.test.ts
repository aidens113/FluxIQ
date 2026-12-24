import { describe, expect, it } from "vitest";
import {
  inspectorGraphSnapshotSchema,
  inspectorItemDetailSchema
} from "@fluxiq/contracts/connections";
import type { KnowledgePack, RuleProvenance } from "@fluxiq/contracts/connections";
import {
  compileKnowledgeBase,
  getInspectorItemDetail,
  projectKnowledgeBaseToInspectorGraph
} from "../index.ts";

function makeProvenance(overrides?: Partial<RuleProvenance>): RuleProvenance {
  return {
    supportCount: 8,
    distinctContextCount: 3,
    logicalCounterexampleCount: 1,
    environmentFaultCount: 0,
    specificity: 3,
    recencyMs: 2500,
    linguisticMatchStrength: 0.92,
    supportIds: ["obs_1", "obs_2"],
    logicalCounterexampleIds: ["ce_1"],
    ...overrides
  };
}

describe("knowledge-base Inspector Graph projector", () => {
  it("projects all node kinds, edges, multi-dimensional descriptors, and item details passing strict schemas", () => {
    const pack: KnowledgePack = {
      schemaVersion: "1.0.0",
      id: "pack.inspect",
      version: "0.1.0",
      name: "Inspector Test Pack",
      layer: "l1_global",
      facts: [
        {
          id: "fact.mug_is_drinkware",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "mug" },
            { kind: "literal", value: "drinkware" }
          ],
          layer: "l1_global",
          evidenceGrade: "validated"
        }
      ],
      lexicon: [
        {
          id: "lex.add_to_bag",
          concept: "add_to_bag",
          surfaceForms: ["add to bag", "add item"],
          polarity: "positive",
          partOfSpeech: "phrase",
          layer: "l1_global",
          evidenceGrade: "validated",
          matchWeight: 0.95
        }
      ],
      rules: [
        {
          kind: "fact",
          id: "rule.fact.buyable",
          name: "Identify Buyable Control",
          stratum: 0,
          layer: "l1_global",
          evidenceGrade: "validated",
          provenance: makeProvenance({ supportCount: 12 }),
          when: [
            {
              atom: {
                predicate: "phrase_concept",
                args: [
                  { kind: "variable", name: "n" },
                  { kind: "literal", value: "add_to_bag" }
                ]
              }
            }
          ],
          assert: {
            predicate: "buyable_control",
            args: [{ kind: "variable", name: "n" }]
          }
        },
        {
          kind: "transition",
          id: "rule.trans.add",
          name: "Activate Buyable Control",
          layer: "l1_global",
          evidenceGrade: "promoted",
          provenance: makeProvenance({ supportCount: 20, distinctContextCount: 5 }),
          when: [
            {
              atom: {
                predicate: "buyable_control",
                args: [{ kind: "variable", name: "n" }]
              }
            }
          ],
          do: {
            action: "activate",
            target: { kind: "variable", name: "n" }
          },
          expect: [{ kind: "context_changed", field: "bag_count" }],
          safety: "reversible"
        },
        {
          kind: "method",
          id: "rule.method.acquire",
          name: "Acquire Item Chunk",
          layer: "l1_global",
          evidenceGrade: "promoted",
          provenance: makeProvenance({ supportCount: 6, recencyMs: 5000 }),
          goal: {
            predicate: "item_in_bag",
            args: [{ kind: "variable", name: "item" }]
          },
          when: [],
          steps: [
            {
              kind: "action",
              action: {
                action: "activate",
                target: { kind: "variable", name: "n" }
              },
              ruleId: "rule.trans.add"
            }
          ],
          verify: [],
          lineage: {
            derivedFromRules: ["rule.trans.add"],
            derivedFromObservationIds: ["obs_1"]
          }
        }
      ]
    };

    const kb = compileKnowledgeBase([pack]);
    const snapshot = projectKnowledgeBaseToInspectorGraph(kb, { generatedAtMs: 9000 });

    // Strict contract schema validation
    expect(() => inspectorGraphSnapshotSchema.parse(snapshot)).not.toThrow();

    // All 6 node kinds present: concept, fact, lexicon, fact_rule, transition_rule, method_rule
    const nodeKinds = new Set(snapshot.nodes.map((node) => node.kind));
    expect(nodeKinds.has("concept")).toBe(true);
    expect(nodeKinds.has("fact")).toBe(true);
    expect(nodeKinds.has("lexicon")).toBe(true);
    expect(nodeKinds.has("fact_rule")).toBe(true);
    expect(nodeKinds.has("transition_rule")).toBe(true);
    expect(nodeKinds.has("method_rule")).toBe(true);

    // Multi-dimensional descriptors include all 7 required dimensions
    const dimKeys = snapshot.dimensions.map((d) => d.key);
    expect(dimKeys).toEqual([
      "layer",
      "evidenceGrade",
      "supportCount",
      "distinctContextCount",
      "specificity",
      "logicalCounterexampleCount",
      "recencyMs"
    ]);
    const supportDim = snapshot.dimensions.find((d) => d.key === "supportCount");
    expect(supportDim?.min).toBe(6);
    expect(supportDim?.max).toBe(20);

    // Edges capture taxonomy (is_a), grounding (grounds_concept), rule dependencies (depends_on),
    // decomposition (decomposes_into), and chunk lineage (derived_from).
    const edgeKinds = new Set(snapshot.edges.map((edge) => edge.kind));
    expect(edgeKinds.has("is_a")).toBe(true);
    expect(snapshot.edges.find((edge) => edge.kind === "is_a")?.confidence).toBe(0.8);
    expect(snapshot.edges.find((edge) => edge.kind === "grounds_concept")?.confidence).toBe(0.8);
    expect(snapshot.edges.every((edge) => edge.confidence !== undefined)).toBe(true);
    expect(edgeKinds.has("grounds_concept")).toBe(true);
    expect(edgeKinds.has("depends_on")).toBe(true);
    expect(edgeKinds.has("decomposes_into")).toBe(true);
    expect(edgeKinds.has("derived_from")).toBe(true);

    // Individual item detail page checks
    const transDetail = getInspectorItemDetail(kb, "rule.trans.add");
    expect(transDetail).toBeDefined();
    expect(() => inspectorItemDetailSchema.parse(transDetail)).not.toThrow();
    expect(transDetail?.payload.kind).toBe("transition_rule");
    expect(transDetail?.provenance?.supportCount).toBe(20);
    expect(transDetail?.outgoingEdges.some((e) => e.targetId === "rule.fact.buyable" && e.kind === "depends_on")).toBe(true);
    expect(transDetail?.incomingEdges.some((e) => e.sourceId === "rule.method.acquire" && e.kind === "decomposes_into")).toBe(true);

    // Concept detail lookup works by both `concept:<name>` and bare `<name>`
    const conceptDetail = getInspectorItemDetail(kb, "mug");
    expect(conceptDetail).toBeDefined();
    expect(() => inspectorItemDetailSchema.parse(conceptDetail)).not.toThrow();
    expect(conceptDetail?.outgoingEdges.some((e) => e.kind === "is_a" && e.targetId === "concept:drinkware")).toBe(true);

    expect(getInspectorItemDetail(kb, "does.not.exist")).toBeUndefined();
  });
});
