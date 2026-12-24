import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConnectionRule,
  FactAtom,
  FactTerm,
  KnowledgePackDigestInput
} from "../../../packages/contracts/src/connections.ts";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  verifyKnowledgeBase
} from "../../../packages/fluxiq/src/runtime/connections/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../../packages/fluxiq/src/runtime/connections/planner/tests/shared-l2-pack.ts";
import {
  CURATED_OEWN_LICENSE,
  CURATED_SCHEMA_ORG_LICENSE,
  buildCuratedSchemaOrgFacts,
  buildCuratedSourcePack,
  buildCuratedWordNetLexicon,
  formatAbBenchmarkMarkdown,
  runKnowledgeTrainerCli,
  runOfflineKnowledgeTrainer,
  runSymbolicAbBenchmark
} from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function makeProvenance(specificity: number) {
  return {
    supportCount: 3,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity,
    recencyMs: 1_000,
    linguisticMatchStrength: 1,
    supportIds: ["offline-teacher-seed"],
    logicalCounterexampleIds: [],
    source: "offline-teacher-test"
  };
}

describe("tools/knowledge-trainer curated source ingestion", () => {
  it("builds license-clean Apache-2.0 Schema.org facts and CC-BY-4.0 WordNet lexicon without ConceptNet/Wikidata", () => {
    const facts = buildCuratedSchemaOrgFacts();
    const lexicon = buildCuratedWordNetLexicon();
    const pack = buildCuratedSourcePack();

    expect(facts.length).toBeGreaterThanOrEqual(40);
    expect(lexicon.length).toBeGreaterThanOrEqual(10);

    for (const fact of facts) {
      expect(fact.license).toBe(CURATED_SCHEMA_ORG_LICENSE);
      expect(fact.source?.toLowerCase()).not.toContain("conceptnet");
      expect(fact.source?.toLowerCase()).not.toContain("wikidata");
    }
    for (const entry of lexicon) {
      expect(entry.license).toBe(CURATED_OEWN_LICENSE);
      expect(entry.source?.toLowerCase()).not.toContain("conceptnet");
      expect(entry.source?.toLowerCase()).not.toContain("wikidata");
    }

    // No ID collisions with FLUXIQ_GLOBAL_MODEL_V0
    const globalFactIds = new Set(FLUXIQ_GLOBAL_MODEL_V0.facts.map((f) => f.id));
    const globalLexIds = new Set(FLUXIQ_GLOBAL_MODEL_V0.lexicon.map((l) => l.id));
    for (const fact of facts) {
      expect(globalFactIds.has(fact.id)).toBe(false);
    }
    for (const entry of lexicon) {
      expect(globalLexIds.has(entry.id)).toBe(false);
    }

    expect(() => knowledgePackSchema.parse(pack)).not.toThrow();
    const { digest, ...withoutDigest } = pack;
    expect(digest).toBe(computeKnowledgePackDigest(withoutDigest));

    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, pack],
      SHARED_BENCHMARK_ENVIRONMENT,
      { rejectShadowedRules: true }
    );
    expect(verification.ok).toBe(true);
    expect(verification.issues).toEqual([]);
  });
});

describe("tools/knowledge-trainer offline trainer with Static Verifier gate", () => {
  it("accepts valid teacher proposals and rejects schema-invalid, cyclic, conflicting, undeclared, and unsafe rules", async () => {
    const sharedL2 = buildSharedBenchmarkDomainPack();
    const targetPack: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "fluxiq.trained.candidate-l2-5",
      version: "0.1.0",
      name: "Offline Trained Candidate Pack",
      layer: "l2_5_workspace",
      environmentId: SHARED_BENCHMARK_ENVIRONMENT.id,
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id, sharedL2.id],
      facts: [],
      lexicon: [],
      rules: []
    };

    const validRule: ConnectionRule = {
      kind: "transition",
      id: "trained.trans.open-warranty",
      name: "Activate available warranty review control",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: makeProvenance(3),
      when: [
        { atom: atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("control")) },
        { atom: atom("node_attr", v("ctrl", "nodeId"), lit("category"), lit("warranty")) },
        { atom: atom("offers_action", v("ctrl", "nodeId"), lit("activate")) }
      ],
      do: { action: "activate", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };

    const cyclicRuleA: ConnectionRule = {
      kind: "fact",
      id: "trained.fact.cycle-a",
      name: "Cyclic rule A",
      stratum: 0,
      layer: "l2_5_workspace",
      evidenceGrade: "hypothesis",
      provenance: makeProvenance(1),
      when: [{ atom: atom("cyclic_state_b", v("n", "nodeId")) }],
      assert: atom("cyclic_state_a", v("n", "nodeId")),
      enabled: true
    };

    const cyclicRuleB: ConnectionRule = {
      kind: "fact",
      id: "trained.fact.cycle-b",
      name: "Cyclic rule B",
      stratum: 0,
      layer: "l2_5_workspace",
      evidenceGrade: "hypothesis",
      provenance: makeProvenance(1),
      when: [{ atom: atom("cyclic_state_a", v("n", "nodeId")) }],
      assert: atom("cyclic_state_b", v("n", "nodeId")),
      enabled: true
    };

    const unsafeLastingRule: ConnectionRule = {
      kind: "transition",
      id: "trained.trans.unsafe-lasting-downgrade",
      name: "Downgraded lasting action safety",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: makeProvenance(2),
      when: [
        { atom: atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("control")) },
        { atom: atom("offers_action", v("ctrl", "nodeId"), lit("commit_order")) }
      ],
      do: { action: "commit_order", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "reversible",
      enabled: true
    };

    const secretAttrRule: ConnectionRule = {
      kind: "transition",
      id: "trained.trans.secret-attr",
      name: "References secret-named attribute",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: makeProvenance(2),
      when: [
        { atom: atom("node_attr", v("ctrl", "nodeId"), lit("apiSecretToken"), lit("x")) },
        { atom: atom("offers_action", v("ctrl", "nodeId"), lit("activate")) }
      ],
      do: { action: "activate", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };

    const undeclaredActionRule: ConnectionRule = {
      kind: "transition",
      id: "trained.trans.undeclared-action",
      name: "Uses undeclared action",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: makeProvenance(1),
      when: [{ atom: atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("control")) }],
      do: { action: "teleport_node", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };

    const conflictRuleA: ConnectionRule = {
      kind: "transition",
      id: "trained.trans.conflict-a",
      name: "Conflict pair A",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: makeProvenance(2),
      when: [
        { atom: atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("special_row")) },
        { atom: atom("offers_action", v("ctrl", "nodeId"), lit("activate")) }
      ],
      do: { action: "activate", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "reversible",
      enabled: true
    };

    const conflictRuleB: ConnectionRule = {
      kind: "transition",
      id: "trained.trans.conflict-b",
      name: "Conflict pair B",
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: makeProvenance(2),
      when: [
        { atom: atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("special_row")) },
        { atom: atom("offers_action", v("ctrl", "nodeId"), lit("activate")) }
      ],
      do: { action: "read_list", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };

    const result = await runOfflineKnowledgeTrainer({
      basePacks: [FLUXIQ_GLOBAL_MODEL_V0, sharedL2],
      targetPack,
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      examples: [
        {
          id: "ex-warranty",
          description: "Open warranty coverage detail panel"
        }
      ],
      traces: [],
      teacher: () => ({
        facts: [
          {
            id: "trained.fact.is_a.extended_warranty.warranty",
            predicate: "is_a",
            args: [lit("extended_warranty"), lit("warranty")],
            layer: "l2_5_workspace",
            evidenceGrade: "validated",
            source: "offline-teacher-test",
            license: CURATED_SCHEMA_ORG_LICENSE
          },
          { id: "broken-fact-missing-args", predicate: "is_a" }
        ],
        lexicon: [
          {
            id: "trained.lex.warranty-review",
            concept: "review_warranty",
            surfaceForms: ["review warranty", "coverage terms"],
            polarity: "neutral",
            partOfSpeech: "phrase",
            layer: "l2_5_workspace",
            evidenceGrade: "linguistic_hypothesis",
            matchWeight: 1,
            source: "offline-teacher-test",
            license: CURATED_OEWN_LICENSE
          }
        ],
        rules: [
          validRule,
          cyclicRuleA,
          cyclicRuleB,
          unsafeLastingRule,
          secretAttrRule,
          undeclaredActionRule,
          conflictRuleA,
          conflictRuleB,
          { kind: "transition", id: "malformed-rule" }
        ]
      })
    });

    expect(result.verification.ok).toBe(true);
    expect(result.verification.issues.filter((i) => i.severity === "error")).toEqual([]);

    expect(result.accepted.facts.map((f) => f.id)).toEqual([
      "trained.fact.is_a.extended_warranty.warranty"
    ]);
    expect(result.accepted.lexicon.map((l) => l.id)).toEqual(["trained.lex.warranty-review"]);
    expect(result.accepted.rules.map((r) => r.id)).toEqual(["trained.trans.open-warranty"]);

    const rejectedById = new Map(result.rejected.map((entry) => [entry.id, entry]));
    expect(rejectedById.get("broken-fact-missing-args")?.reason).toBe("schema_invalid");
    expect(rejectedById.get("malformed-rule")?.reason).toBe("schema_invalid");
    expect(rejectedById.get("trained.fact.cycle-a")?.reason).toBe("static_verifier_error");
    expect(rejectedById.get("trained.fact.cycle-b")?.reason).toBe("static_verifier_error");
    expect(rejectedById.get("trained.trans.unsafe-lasting-downgrade")?.reason).toBe(
      "static_verifier_error"
    );
    expect(
      rejectedById
        .get("trained.trans.unsafe-lasting-downgrade")
        ?.issues?.some((issue) => issue.code === "safety_violation")
    ).toBe(true);
    expect(rejectedById.get("trained.trans.secret-attr")?.reason).toBe("static_verifier_error");
    expect(rejectedById.get("trained.trans.undeclared-action")?.reason).toBe(
      "static_verifier_error"
    );
    expect(rejectedById.get("trained.trans.conflict-a")?.reason).toBe("static_verifier_error");
    expect(rejectedById.get("trained.trans.conflict-b")?.reason).toBe("static_verifier_error");

    // Canonical SHA-256 digest matches content
    const { digest, ...payloadWithoutDigest } = result.pack;
    expect(digest).toBe(computeKnowledgePackDigest(payloadWithoutDigest));
  });
});

describe("tools/knowledge-trainer 5-environment A/B benchmark runner", () => {
  it("passes all 5 synthetic environments at 0 LLM calls, <10ms median latency, chunk savings, 0-decision Flow replay, and 1->0 teacher cost decay", async () => {
    const report = await runSymbolicAbBenchmark();

    // 1. Symbolic Cold L2 across all 5 environments
    expect(report.coldL2.totalCount).toBe(5);
    expect(report.coldL2.passedCount).toBe(5);
    expect(report.coldL2.totalLlmCalls).toBe(0);
    expect(report.coldL2.totalStaticVerifierIssues).toBe(0);
    expect(report.coldL2.overallProofTreeCoveragePct).toBe(100);
    expect(report.coldL2.overallMedianDecisionMs).toBeLessThan(10);
    for (const env of report.coldL2.environments) {
      expect(env.passed).toBe(true);
      expect(env.llmCalls).toBe(0);
      expect(env.staticVerifierIssues).toBe(0);
      expect(env.proofTreeCoveragePct).toBe(100);
      expect(env.medianDecisionMs).toBeLessThan(10);
    }

    // 2. Symbolic Chunked Transfer (Store A -> MethodRule chunk -> unseen Store B)
    expect(report.chunkedTransfer.passed).toBe(true);
    expect(report.chunkedTransfer.staticVerifierIssues).toBe(0);
    expect(report.chunkedTransfer.llmCalls).toBe(0);
    expect(report.chunkedTransfer.chunkFiredSteps).toBeGreaterThanOrEqual(2);
    expect(report.chunkedTransfer.chunkedRulesEvaluated).toBeLessThan(
      report.chunkedTransfer.baselineRulesEvaluated
    );
    expect(report.chunkedTransfer.evaluationReductionPct).toBeGreaterThan(0);

    // 3. Symbolic Compiled Flow Replay (Store A Run #2)
    expect(report.compiledFlowReplay.offlineVerificationOk).toBe(true);
    expect(report.compiledFlowReplay.offlineVerificationIssues).toBe(0);
    expect(report.compiledFlowReplay.passed).toBe(true);
    expect(report.compiledFlowReplay.stepsExecuted).toBe(3);
    expect(report.compiledFlowReplay.reasoningDecisions).toBe(0);
    expect(report.compiledFlowReplay.llmCalls).toBe(0);

    // 4. Teacher-on-Gap + Learning Cost Decay Curve (1 -> 0 -> 0)
    expect(report.teacherCostDecay.staticVerifierIssues).toBe(0);
    expect(report.teacherCostDecay.teacherRequestSecretFree).toBe(true);
    expect(report.teacherCostDecay.runs).toHaveLength(3);
    expect(report.teacherCostDecay.runs.every((run) => run.passed)).toBe(true);
    expect(report.teacherCostDecay.runs.map((run) => run.teacherCalls)).toEqual([1, 0, 0]);
    expect(report.teacherCostDecay.runs.map((run) => run.cumulativeTeacherCalls)).toEqual([
      1, 1, 1
    ]);

    // 5. Reference LLM Baseline Comparison (clearly marked estimated)
    expect(report.referenceLlmBaseline.estimated).toBe(true);
    expect(report.referenceLlmBaseline.scalingCurve).toHaveLength(5);
    expect(report.referenceLlmBaseline.estimatedSpeedupFactor).toBeGreaterThan(10);

    // Markdown formatter & CLI entrypoint
    const markdown = formatAbBenchmarkMarkdown(report);
    expect(markdown).toContain("## 1. Symbolic Cold L2");
    expect(markdown).toContain("## 2. Symbolic Chunked Transfer");
    expect(markdown).toContain("## 3. Symbolic Compiled Flow Replay");
    expect(markdown).toContain("## 4. Teacher-on-Gap + Learning Cost Decay Curve");
    expect(markdown).toContain("## 5. Reference LLM-Every-Step Baseline Comparison (Estimated Reference Model)");

    let cliPrinted = "";
    await runKnowledgeTrainerCli((text) => {
      cliPrinted = text;
    });
    expect(cliPrinted).toContain("5/5 PASS");
    expect(cliPrinted).toContain("Estimated Reference Model");
  });
});
