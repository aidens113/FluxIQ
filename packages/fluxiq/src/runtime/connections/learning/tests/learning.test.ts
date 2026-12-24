import { describe, expect, it } from "vitest";
import type { TransitionRule } from "@fluxiq/contracts/connections";
import {
  createAuthDetourPortalBenchmark,
  SHARED_BENCHMARK_ENVIRONMENT,
  SyntheticWorld
} from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import {
  classifyExecutionOutcome,
  evaluateAndPromoteRule,
  induceTransitionRuleFromSamples,
  recordExecutionSampleOutcome,
  specializeRuleFromCounterexample,
  type ObservedTransitionSample
} from "../index.ts";
import { buildPositiveDossierSample, buildUnguardedDossierRule, makeObs } from "./fixtures.ts";

describe("Phase 4 symbolic learning engine", () => {
  it("induces a clean generalized TransitionRule from 3 positive examples with exact provenance", () => {
    const samples: ObservedTransitionSample[] = [
      buildPositiveDossierSample({
        sampleId: "s1",
        contextKey: "vault_alpha",
        nodeId: "n_doc_1",
        parentId: "n_list_1",
        volatileLabel: "Q1 Operations Digest #101",
        queryTerm: "operations",
        observedAtMs: 1_000,
        matchStrength: 0.9
      }),
      buildPositiveDossierSample({
        sampleId: "s2",
        contextKey: "vault_beta",
        nodeId: "n_doc_2",
        parentId: "n_list_2",
        volatileLabel: "Q2 Treasury Ledger #204",
        queryTerm: "finance",
        observedAtMs: 2_000,
        matchStrength: 0.8
      }),
      buildPositiveDossierSample({
        sampleId: "s3",
        contextKey: "vault_gamma",
        nodeId: "n_doc_3",
        parentId: "n_list_3",
        volatileLabel: "Q3 Logistics Audit #309",
        queryTerm: "logistics",
        observedAtMs: 3_000,
        matchStrength: 0.7
      })
    ];

    const induced = induceTransitionRuleFromSamples({
      ruleId: "l25.open_dossier",
      samples,
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      nowMs: 3_500
    });

    expect(induced.ok).toBe(true);
    const rule = induced.rule as TransitionRule;

    expect(rule.layer).toBe("l2_5_workspace");
    expect(rule.evidenceGrade).toBe("hypothesis");
    expect(rule.safety).toBe("reversible");
    expect(rule.provenance.supportCount).toBe(3);
    expect(rule.provenance.distinctContextCount).toBe(3);
    expect(rule.provenance.supportIds).toEqual(["s1", "s2", "s3"]);
    expect(rule.provenance.logicalCounterexampleCount).toBe(0);
    expect(rule.provenance.environmentFaultCount).toBe(0);
    expect(rule.provenance.specificity).toBe(rule.when.length);
    expect(rule.provenance.linguisticMatchStrength).toBeCloseTo(0.8, 4);

    expect(rule.when).toContainEqual({
      atom: {
        predicate: "offers_action",
        args: [
          { kind: "variable", name: "$target", valueType: "nodeId" },
          { kind: "literal", value: "activate" }
        ]
      },
      expectedTruth: "true"
    });
    expect(rule.when).toContainEqual({
      atom: {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: "$target", valueType: "nodeId" },
          { kind: "literal", value: "role" },
          { kind: "literal", value: "dossier" }
        ]
      },
      expectedTruth: "true"
    });
    expect(rule.when).toContainEqual({
      atom: {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: "$target", valueType: "nodeId" },
          { kind: "literal", value: "category" },
          { kind: "variable", name: "$topic", valueType: "string" }
        ]
      },
      expectedTruth: "true"
    });
    expect(rule.when).toContainEqual({
      atom: {
        predicate: "phrase_concept",
        args: [
          { kind: "variable", name: "$target", valueType: "nodeId" },
          { kind: "literal", value: "open_record" },
          { kind: "literal", value: "positive" }
        ]
      },
      expectedTruth: "true"
    });
    expect(rule.when).toContainEqual({
      atom: {
        predicate: "child_of",
        args: [
          { kind: "variable", name: "$target", valueType: "nodeId" },
          { kind: "variable", name: "$parent", valueType: "nodeId" }
        ]
      },
      expectedTruth: "true"
    });

    expect(induced.droppedVolatileAttributes).toContain("label");
    expect(induced.generalizedVariables).toEqual([
      { variableName: "$topic", bindingKey: "topic", valueType: "string" }
    ]);
    expect(rule.expect).toContainEqual({
      kind: "context_changed",
      field: "screen",
      expectedValue: { kind: "literal", value: "dossier_detail" }
    });
    expect(rule.expect).toContainEqual({
      kind: "fact",
      atom: {
        predicate: "view_state",
        args: [{ kind: "literal", value: "dossier_opened" }]
      },
      truth: "true"
    });
  });

  it("specializes the when-guard on 1 logical counterexample (auth redirect) instead of refuting blindly", () => {
    const positives: ObservedTransitionSample[] = [
      buildPositiveDossierSample({
        sampleId: "pos_1",
        contextKey: "portal_a",
        nodeId: "n_doc_a",
        parentId: "n_list_a",
        volatileLabel: "Audit A",
        queryTerm: "finance",
        observedAtMs: 1_000,
        matchStrength: 0.9,
        includeAuthenticatedState: true
      }),
      buildPositiveDossierSample({
        sampleId: "pos_2",
        contextKey: "portal_b",
        nodeId: "n_doc_b",
        parentId: "n_list_b",
        volatileLabel: "Audit B",
        queryTerm: "operations",
        observedAtMs: 2_000,
        matchStrength: 0.9,
        includeAuthenticatedState: true
      })
    ];

    const unguardedRule = buildUnguardedDossierRule(
      "l25.open_dossier",
      ["pos_1", "pos_2"],
      "corroborated"
    );

    const authRedirectCounterexample: ObservedTransitionSample = {
      sampleId: "cex_auth_1",
      contextKey: "portal_c",
      beforeObservations: [
        makeObs(
          "cex:offers",
          "offers_action",
          [
            { kind: "nodeId", nodeId: "n_doc_c" },
            { kind: "literal", value: "activate" }
          ],
          { nodeId: "n_doc_c" }
        ),
        makeObs(
          "cex:role",
          "node_attr",
          [
            { kind: "nodeId", nodeId: "n_doc_c" },
            { kind: "literal", value: "role" },
            { kind: "literal", value: "dossier" }
          ],
          { nodeId: "n_doc_c" }
        ),
        makeObs("cex:gate", "view_state", [{ kind: "literal", value: "auth_gate" }])
      ],
      action: "activate",
      targetNodeId: "n_doc_c",
      afterObservations: [
        makeObs("cex:after_auth", "view_state", [{ kind: "literal", value: "auth_required" }], {
          stepIndex: 1
        })
      ],
      stateDiff: {
        nodesAdded: ["n_passcode_field"],
        nodesRemoved: [],
        attrsChanged: [],
        contextChanged: [
          { field: "screen", previousValue: "portal_lobby", nextValue: "auth_verification" }
        ],
        actionId: "activate",
        targetNodeId: "n_doc_c"
      },
      outcome: "unexpected",
      observedAtMs: 4_000
    };

    expect(classifyExecutionOutcome(authRedirectCounterexample)).toBe("logical_counterexample");

    const specialized = specializeRuleFromCounterexample({
      rule: unguardedRule,
      positiveSamples: positives,
      counterexample: authRedirectCounterexample,
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      nowMs: 4_500
    });

    expect(specialized.ok).toBe(true);
    expect(specialized.rule.evidenceGrade).not.toBe("refuted");
    expect(specialized.addedGuards).toEqual([
      {
        atom: {
          predicate: "view_state",
          args: [{ kind: "literal", value: "authenticated" }]
        },
        expectedTruth: "true"
      }
    ]);
    expect(specialized.rule.when).toContainEqual(specialized.addedGuards[0]);
    expect(specialized.rule.provenance.supportIds).toEqual(["pos_1", "pos_2"]);
    expect(specialized.rule.provenance.logicalCounterexampleCount).toBe(1);
    expect(specialized.rule.provenance.logicalCounterexampleIds).toEqual(["cex_auth_1"]);
    expect(specialized.rule.provenance.specificity).toBe(3);
    expect(specialized.detourHypothesis?.observedAfterContext).toEqual({
      screen: "auth_verification"
    });
  });

  it("records transient transport faults on environmentFaultCount without refuting or altering guards", () => {
    const rule = induceTransitionRuleFromSamples({
      ruleId: "l25.open_dossier",
      samples: [
        buildPositiveDossierSample({
          sampleId: "s1",
          contextKey: "vault_1",
          nodeId: "n1",
          parentId: "p1",
          volatileLabel: "Doc 1",
          queryTerm: "finance",
          observedAtMs: 1_000,
          matchStrength: 0.9
        })
      ],
      environment: SHARED_BENCHMARK_ENVIRONMENT
    }).rule as TransitionRule;

    const faultSamples: ObservedTransitionSample[] = [
      {
        sampleId: "fault_timeout",
        contextKey: "vault_2",
        beforeObservations: [],
        action: "activate",
        targetNodeId: "n2",
        afterObservations: [],
        stateDiff: { nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [] },
        outcome: "transport_error",
        errorKind: "timeout",
        observedAtMs: 5_000
      },
      {
        sampleId: "fault_lost_answer",
        contextKey: "vault_3",
        beforeObservations: [],
        action: "activate",
        targetNodeId: "n3",
        afterObservations: [],
        stateDiff: { nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [] },
        outcome: "unexpected",
        errorKind: "lost_answer",
        observedAtMs: 5_100
      },
      {
        sampleId: "fault_unsettled",
        contextKey: "vault_4",
        beforeObservations: [],
        action: "activate",
        targetNodeId: "n4",
        afterObservations: [],
        stateDiff: { nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [] },
        outcome: "unexpected",
        errorKind: "view_unsettled",
        observedAtMs: 5_200
      }
    ];

    for (const fault of faultSamples) {
      expect(classifyExecutionOutcome(fault)).toBe("environment_fault");
    }

    const updated = recordExecutionSampleOutcome(rule, faultSamples[0] as ObservedTransitionSample);
    expect(updated.classification).toBe("environment_fault");
    expect(updated.rule.evidenceGrade).toBe(rule.evidenceGrade);
    expect(updated.rule.evidenceGrade).not.toBe("refuted");
    expect(updated.rule.provenance.environmentFaultCount).toBe(1);
    expect(updated.rule.provenance.logicalCounterexampleCount).toBe(0);
    expect(updated.rule.when).toEqual(rule.when);

    const noSpec = specializeRuleFromCounterexample({
      rule: updated.rule,
      positiveSamples: [],
      counterexample: faultSamples[1] as ObservedTransitionSample,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });
    expect(noSpec.ok).toBe(false);
    expect(noSpec.addedGuards).toEqual([]);
    expect(noSpec.rule.evidenceGrade).toBe(rule.evidenceGrade);
    expect(noSpec.rule.provenance.environmentFaultCount).toBe(2);
    expect(noSpec.rule.provenance.logicalCounterexampleCount).toBe(0);
  });

  it("rejects an over-generalized candidate contradicting a held-out recording and promotes once specialized", () => {
    const positives = [
      buildPositiveDossierSample({
        sampleId: "train_1",
        contextKey: "vault_a",
        nodeId: "n1",
        parentId: "p1",
        volatileLabel: "Digest A",
        queryTerm: "finance",
        observedAtMs: 1_000,
        matchStrength: 0.9,
        includeAuthenticatedState: true
      }),
      buildPositiveDossierSample({
        sampleId: "train_2",
        contextKey: "vault_b",
        nodeId: "n2",
        parentId: "p2",
        volatileLabel: "Digest B",
        queryTerm: "finance",
        observedAtMs: 2_000,
        matchStrength: 0.9,
        includeAuthenticatedState: true
      }),
      buildPositiveDossierSample({
        sampleId: "train_3",
        contextKey: "vault_c",
        nodeId: "n3",
        parentId: "p3",
        volatileLabel: "Digest C",
        queryTerm: "finance",
        observedAtMs: 3_000,
        matchStrength: 0.9,
        includeAuthenticatedState: true
      })
    ];

    const overGeneralized = buildUnguardedDossierRule("l25.open_dossier_overgeneral", [
      "train_1",
      "train_2",
      "train_3"
    ]);
    const heldOutPositive = buildPositiveDossierSample({
      sampleId: "heldout_pos_1",
      contextKey: "vault_d",
      nodeId: "n4",
      parentId: "p4",
      volatileLabel: "Digest D",
      queryTerm: "finance",
      observedAtMs: 4_000,
      matchStrength: 0.9,
      includeAuthenticatedState: true
    });

    const authPortal = createAuthDetourPortalBenchmark();
    const portalWorld = new SyntheticWorld(authPortal.environment, authPortal.worldSpec);
    const beforeView = portalWorld.currentView();
    const afterRedirect = portalWorld.execute("activate", { target: "p-restricted-ledger" });
    expect(afterRedirect.ok).toBe(true);

    const verificationRecordings = [
      { recordingId: "rec_positive_authenticated", samples: [heldOutPositive] },
      {
        recordingId: "rec_auth_redirect_detour",
        beforeView,
        afterView: afterRedirect.view!,
        action: "activate",
        targetRef: "p-restricted-ledger",
        contextKey: "portal_unauthenticated"
      }
    ];

    const rejectedDecision = evaluateAndPromoteRule({
      candidate: overGeneralized,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings,
      nowMs: 5_000
    });

    expect(rejectedDecision.accepted).toBe(false);
    expect(rejectedDecision.staticVerification.ok).toBe(true);
    expect(rejectedDecision.contradictions[0]?.recordingId).toBe("rec_auth_redirect_detour");
    expect(rejectedDecision.promotedRule).toBeUndefined();

    const authDetourSample: ObservedTransitionSample = {
      sampleId: "cex_detour_1",
      contextKey: "portal_unauthenticated",
      beforeObservations: [
        makeObs(
          "cex:offers",
          "offers_action",
          [
            { kind: "nodeId", nodeId: "n_restricted" },
            { kind: "literal", value: "activate" }
          ],
          { nodeId: "n_restricted" }
        ),
        makeObs(
          "cex:role",
          "node_attr",
          [
            { kind: "nodeId", nodeId: "n_restricted" },
            { kind: "literal", value: "role" },
            { kind: "literal", value: "dossier" }
          ],
          { nodeId: "n_restricted" }
        )
      ],
      action: "activate",
      targetNodeId: "n_restricted",
      afterObservations: [],
      stateDiff: {
        nodesAdded: [],
        nodesRemoved: [],
        attrsChanged: [],
        contextChanged: [
          { field: "screen", previousValue: "portal_lobby", nextValue: "auth_verification" }
        ]
      },
      outcome: "unexpected"
    };

    const specialized = specializeRuleFromCounterexample({
      rule: overGeneralized,
      positiveSamples: positives,
      counterexample: authDetourSample,
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      nowMs: 5_100
    });
    expect(specialized.ok).toBe(true);

    const acceptedDecision = evaluateAndPromoteRule({
      candidate: specialized.rule,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings,
      nowMs: 5_200
    });

    expect(acceptedDecision.accepted).toBe(true);
    expect(acceptedDecision.contradictions).toEqual([]);
    expect(acceptedDecision.matchedTransitions).toBe(1);
    expect(acceptedDecision.previousGrade).toBe("hypothesis");
    expect(acceptedDecision.nextGrade).toBe("promoted");
    expect(acceptedDecision.promotedRule?.evidenceGrade).toBe("promoted");
  });
});
