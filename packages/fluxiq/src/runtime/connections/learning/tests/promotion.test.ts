import { describe, expect, it } from "vitest";
import type { TransitionRule } from "@fluxiq/contracts/connections";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import {
  evaluateAndPromoteRule,
  induceTransitionRuleFromSamples,
  specializeRuleFromCounterexample,
  type ObservedTransitionSample
} from "../index.ts";
import { buildPositiveDossierSample, makeObs } from "./fixtures.ts";

describe("Phase 4 safety, absence-guard specialization, and promotion ladder", () => {
  it("derives fail-closed lasting safety for financial commit actions", () => {
    const sample: ObservedTransitionSample = {
      sampleId: "commit_1",
      contextKey: "checkout_a",
      beforeObservations: [
        makeObs(
          "c1:offers",
          "offers_action",
          [
            { kind: "nodeId", nodeId: "n_commit" },
            { kind: "literal", value: "commit_order" }
          ],
          { nodeId: "n_commit" }
        )
      ],
      action: "commit_order",
      targetNodeId: "n_commit",
      afterObservations: [],
      stateDiff: {
        nodesAdded: [],
        nodesRemoved: [],
        attrsChanged: [],
        contextChanged: [{ field: "screen", previousValue: "review", nextValue: "receipt" }]
      },
      outcome: "matched"
    };

    const result = induceTransitionRuleFromSamples({
      ruleId: "l25.commit_order",
      samples: [sample],
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });

    expect(result.ok).toBe(true);
    expect(result.rule?.safety).toBe("lasting");
  });

  it("immediately rejects candidates that fail the Static Knowledge Verifier", () => {
    const unsafeCandidate: TransitionRule = {
      kind: "transition",
      id: "l25.unsafe_lasting",
      layer: "l2_5_workspace",
      evidenceGrade: "hypothesis",
      provenance: {
        supportCount: 3,
        distinctContextCount: 2,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 1,
        recencyMs: 1_000,
        linguisticMatchStrength: 0,
        supportIds: ["s1", "s2", "s3"],
        logicalCounterexampleIds: []
      },
      when: [
        {
          atom: {
            predicate: "offers_action",
            args: [
              { kind: "variable", name: "$target", valueType: "nodeId" },
              { kind: "literal", value: "commit_order" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      do: {
        action: "commit_order",
        target: { kind: "variable", name: "$target", valueType: "nodeId" }
      },
      expect: [],
      safety: "reversible"
    };

    const decision = evaluateAndPromoteRule({
      candidate: unsafeCandidate,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings: []
    });

    expect(decision.accepted).toBe(false);
    expect(decision.staticVerification.ok).toBe(false);
    expect(decision.staticVerification.issues.some((issue) => issue.code === "safety_violation")).toBe(
      true
    );
  });

  it("synthesizes an open-world absence guard when a detour indicator is present only in the counterexample", () => {
    const positives = [
      buildPositiveDossierSample({
        sampleId: "abs_pos_1",
        contextKey: "vault_1",
        nodeId: "n_1",
        parentId: "p_1",
        volatileLabel: "Report 1",
        queryTerm: "ops",
        observedAtMs: 1_000,
        matchStrength: 0.9
      })
    ];

    const rule = induceTransitionRuleFromSamples({
      ruleId: "l25.open_dossier_absence",
      samples: positives,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    }).rule as TransitionRule;

    const gateCounterexample: ObservedTransitionSample = {
      sampleId: "abs_cex_1",
      contextKey: "vault_gate",
      beforeObservations: [
        makeObs(
          "g:offers",
          "offers_action",
          [
            { kind: "nodeId", nodeId: "n_g" },
            { kind: "literal", value: "activate" }
          ],
          { nodeId: "n_g" }
        ),
        makeObs(
          "g:role",
          "node_attr",
          [
            { kind: "nodeId", nodeId: "n_g" },
            { kind: "literal", value: "role" },
            { kind: "literal", value: "dossier" }
          ],
          { nodeId: "n_g" }
        ),
        makeObs("g:auth_gate", "view_state", [{ kind: "literal", value: "auth_gate" }])
      ],
      action: "activate",
      targetNodeId: "n_g",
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
      rule,
      positiveSamples: positives,
      counterexample: gateCounterexample,
      environment: SHARED_BENCHMARK_ENVIRONMENT
    });

    expect(specialized.ok).toBe(true);
    expect(specialized.addedGuards).toEqual([
      {
        atom: {
          predicate: "view_state",
          args: [{ kind: "literal", value: "auth_gate" }]
        },
        expectedTruth: "unknown"
      }
    ]);
  });

  it("progresses deterministically across hypothesis -> corroborated -> validated -> promoted", () => {
    const s1 = buildPositiveDossierSample({
      sampleId: "g1",
      contextKey: "ctx_1",
      nodeId: "ng1",
      parentId: "pg1",
      volatileLabel: "Item 1",
      queryTerm: "finance",
      observedAtMs: 1_000,
      matchStrength: 0.9
    });
    const s2 = buildPositiveDossierSample({
      sampleId: "g2",
      contextKey: "ctx_1",
      nodeId: "ng2",
      parentId: "pg2",
      volatileLabel: "Item 2",
      queryTerm: "finance",
      observedAtMs: 2_000,
      matchStrength: 0.9
    });
    const s3 = buildPositiveDossierSample({
      sampleId: "g3",
      contextKey: "ctx_2",
      nodeId: "ng3",
      parentId: "pg3",
      volatileLabel: "Item 3",
      queryTerm: "finance",
      observedAtMs: 3_000,
      matchStrength: 0.9
    });

    const oneSampleRule = induceTransitionRuleFromSamples({
      ruleId: "l25.grade_ladder",
      samples: [s1],
      environment: SHARED_BENCHMARK_ENVIRONMENT
    }).rule as TransitionRule;

    const d1 = evaluateAndPromoteRule({
      candidate: oneSampleRule,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings: []
    });
    expect(d1.accepted).toBe(true);
    expect(d1.nextGrade).toBe("hypothesis");

    const twoSampleRule = induceTransitionRuleFromSamples({
      ruleId: "l25.grade_ladder",
      samples: [s1, s2],
      environment: SHARED_BENCHMARK_ENVIRONMENT
    }).rule as TransitionRule;
    const d2 = evaluateAndPromoteRule({
      candidate: twoSampleRule,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings: []
    });
    expect(d2.accepted).toBe(true);
    expect(d2.nextGrade).toBe("corroborated");

    const d3 = evaluateAndPromoteRule({
      candidate: d2.promotedRule as TransitionRule,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings: [{ recordingId: "rec_same_ctx", samples: [s2] }]
    });
    expect(d3.accepted).toBe(true);
    expect(d3.nextGrade).toBe("validated");

    const threeSampleRule = induceTransitionRuleFromSamples({
      ruleId: "l25.grade_ladder",
      samples: [s1, s2, s3],
      environment: SHARED_BENCHMARK_ENVIRONMENT
    }).rule as TransitionRule;
    const d4 = evaluateAndPromoteRule({
      candidate: threeSampleRule,
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0],
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      verificationRecordings: [{ recordingId: "rec_cross_ctx", samples: [s3] }]
    });
    expect(d4.accepted).toBe(true);
    expect(d4.nextGrade).toBe("promoted");
  });
});
