import { describe, expect, it } from "vitest";
import { symbolicObservationSchema } from "@fluxiq/contracts/connections";
import type { ConceptLexiconEntry, SymbolicObservation } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { hasNodeRef, ingestEnvironmentView, resolveNodeRef } from "../index.ts";

function buildTestEnvironment() {
  return defineEnvironment({
    id: "catalog-board",
    title: "Catalog Board",
    runtime: "catalog-board",
    attributes: {
      role: { weight: 3 },
      label: { weight: 4 },
      status: { state: true },
      internal_rank: { weight: 1, exposeToReasoner: false },
      linked_control: { modelFormat: "node" },
      tags: {},
      secret_pin: { state: true }
    },
    identity: {
      idFrom: ["role", "label"]
    },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() })
      },
      inspect_item: {
        description: "Read visible item data.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        offeredOn: "shown"
      },
      place_order: {
        description: "Confirm and submit an order.",
        params: z.object({ target: environmentNodeId() }),
        lasting: "money"
      }
    },
    guidance: {
      instructions: "Operate controls in the catalog board."
    }
  });
}

describe("working-memory ingestEnvironmentView", () => {
  it("strips secret values, isolates client refs, and filters undeclared or unexposed attributes", () => {
    const environment = buildTestEnvironment();
    const view: EnvironmentView = {
      settled: true,
      context: {
        section: "inventory",
        stage: "review"
      },
      nodes: [
        {
          ref: "client-ref-card-1",
          attributes: {
            role: "card",
            label: "Ceramic Mug",
            status: "available",
            internal_rank: 99,
            undeclared_noise: "should-not-leak",
            secret_pin: "TOP-SECRET-9876",
            linked_control: "client-ref-trigger-1"
          },
          secret: ["secret_pin"],
          children: [
            {
              ref: "client-ref-trigger-1",
              attributes: {
                role: "trigger",
                label: "Add Item",
                tags: ["primary", "stock"]
              },
              actions: ["activate", "unknown_undeclared_action"]
            },
            {
              ref: "client-ref-hidden-1",
              hidden: true,
              attributes: {
                role: "trigger",
                label: "Hidden Control"
              },
              actions: ["activate"]
            }
          ]
        }
      ]
    };

    const state = ingestEnvironmentView({
      environment,
      view,
      viewSequence: 2,
      observedAtMs: 1200
    });

    // Serialized state and all observations must NEVER contain secret values or raw client refs.
    const serializedState = JSON.stringify({
      snapshotId: state.snapshotId,
      context: state.context,
      nodes: [...state.nodes.values()],
      observations: state.observations,
      stateSignature: state.stateSignature
    });
    expect(serializedState).not.toContain("TOP-SECRET-9876");
    expect(serializedState).not.toContain("client-ref-card-1");
    expect(serializedState).not.toContain("client-ref-trigger-1");
    expect(serializedState).not.toContain("should-not-leak");
    expect(serializedState).not.toContain("internal_rank");
    expect(serializedState).not.toContain("Hidden Control");
    expect(serializedState).not.toContain("unknown_undeclared_action");

    // Every emitted observation strictly validates against the contract schema.
    for (const obs of state.observations) {
      expect(() => symbolicObservationSchema.parse(obs)).not.toThrow();
    }

    // Two visible nodes (hidden node excluded), deterministic Core IDs minted.
    expect(state.nodes.size).toBe(2);
    const cardId = state.rootNodeIds[0];
    expect(cardId).toMatch(/^n[a-z2-7]{8}$/);
    const cardSnapshot = cardId !== undefined ? state.nodes.get(cardId) : undefined;
    expect(cardSnapshot?.childIds).toHaveLength(1);
    const triggerId = cardSnapshot?.childIds[0];
    expect(triggerId).toMatch(/^n[a-z2-7]{8}$/);

    // Private side map resolves refs via helper and method without leaking into state values.
    expect(cardId !== undefined && hasNodeRef(state, cardId)).toBe(true);
    expect(cardId !== undefined ? resolveNodeRef(state, cardId) : undefined).toBe("client-ref-card-1");
    expect(triggerId !== undefined ? state.resolveRef(triggerId) : undefined).toBe("client-ref-trigger-1");

    // Node-reference attribute was translated to Core nodeId, never raw ref.
    expect(cardSnapshot?.attributes["linked_control"]).toBe(triggerId);

    // Offered actions include declared node actions plus `offeredOn: "shown"` actions.
    const triggerSnapshot = triggerId !== undefined ? state.nodes.get(triggerId) : undefined;
    expect(triggerSnapshot?.actions).toEqual(["activate", "inspect_item"]);

    // Typed observations emitted accurately.
    const predicates = new Set(state.observations.map((obs) => obs.predicate));
    expect(predicates.has("node_present")).toBe(true);
    expect(predicates.has("child_of")).toBe(true);
    expect(predicates.has("node_attr")).toBe(true);
    expect(predicates.has("offers_action")).toBe(true);
    expect(predicates.has("view_context")).toBe(true);
    expect(state.observationsByPredicate.get("view_context")).toHaveLength(2);
  });

  it("handles identical idFrom attributes deterministically with collision counters and emits O(k) ordered siblings", () => {
    const environment = buildTestEnvironment();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "container-ref",
          attributes: { role: "group", label: "Actions" },
          children: [
            {
              ref: "dup-ref-a",
              attributes: { role: "trigger", label: "Select" },
              actions: ["activate"]
            },
            {
              ref: "dup-ref-b",
              attributes: { role: "trigger", label: "Select" },
              actions: ["activate"]
            }
          ]
        }
      ]
    };

    const firstRun = ingestEnvironmentView({ environment, view });
    const secondRun = ingestEnvironmentView({ environment, view });

    expect([...firstRun.nodes.keys()]).toEqual([...secondRun.nodes.keys()]);
    expect(firstRun.stateSignature).toBe(secondRun.stateSignature);

    const groupId = firstRun.rootNodeIds[0];
    const children = groupId !== undefined ? (firstRun.nodes.get(groupId)?.childIds ?? []) : [];
    expect(children).toHaveLength(2);
    expect(children[0]).not.toBe(children[1]);
    expect(children[0]).toMatch(/^n[a-z2-7]{8}$/);
    expect(children[1]).toMatch(/^n[a-z2-7]{8}$/);

    // Quadratic all-pairs sibling_of is replaced by O(k) child_index and next_sibling.
    expect(firstRun.observationsByPredicate.get("sibling_of") ?? []).toHaveLength(0);
    const childIndices = firstRun.observationsByPredicate.get("child_index") ?? [];
    expect(childIndices.map((obs) => obs.args)).toEqual([
      [{ kind: "nodeId", nodeId: groupId! }, { kind: "literal", value: "0" }],
      [{ kind: "nodeId", nodeId: children[0]! }, { kind: "literal", value: "0" }],
      [{ kind: "nodeId", nodeId: children[1]! }, { kind: "literal", value: "1" }]
    ]);
    const nextSiblings = firstRun.observationsByPredicate.get("next_sibling") ?? [];
    expect(nextSiblings.map((obs) => obs.args)).toEqual([
      [{ kind: "nodeId", nodeId: children[0]! }, { kind: "nodeId", nodeId: children[1]! }]
    ]);
  });

  it("invokes optional groundText callback on exposed string attributes and appends grounded observations", () => {
    const environment = buildTestEnvironment();
    const lexicon: ConceptLexiconEntry[] = [
      {
        id: "lex.add_item",
        concept: "add_to_bag",
        surfaceForms: ["add item"],
        polarity: "positive",
        layer: "l1_global",
        evidenceGrade: "validated"
      }
    ];

    const calls: string[] = [];
    const groundText = (input: {
      readonly nodeId: string;
      readonly attribute: string;
      readonly text: string;
      readonly stepIndex: number;
      readonly observedAtMs: number;
      readonly lexicon?: readonly ConceptLexiconEntry[];
    }): readonly SymbolicObservation[] => {
      calls.push(`${input.attribute}:${input.text}`);
      if (input.text === "Add Item" && input.lexicon?.some((e) => e.concept === "add_to_bag")) {
        return [
          {
            id: `ground_${input.nodeId}_${input.attribute}`,
            predicate: "phrase_concept",
            args: [
              { kind: "nodeId", nodeId: input.nodeId },
              { kind: "literal", value: "add_to_bag" }
            ],
            truth: "true",
            stepIndex: input.stepIndex,
            observedAtMs: input.observedAtMs,
            nodeId: input.nodeId,
            evidenceGrade: "linguistic_hypothesis",
            matchStrength: 0.95,
            source: "test.grounder"
          }
        ];
      }
      return [];
    };

    const state = ingestEnvironmentView({
      environment,
      lexicon,
      groundText,
      view: {
        settled: true,
        nodes: [
          {
            ref: "ref-btn",
            attributes: {
              role: "trigger",
              label: "Add Item",
              secret_pin: "Add Item"
            },
            secret: ["secret_pin"]
          }
        ]
      }
    });

    // groundText ran on role and label, never on secret_pin.
    expect(calls).toEqual(["label:Add Item", "role:trigger"]);
    const grounded = state.observationsByPredicate.get("phrase_concept") ?? [];
    expect(grounded).toHaveLength(1);
    expect(grounded[0]?.evidenceGrade).toBe("linguistic_hypothesis");
  });
});
