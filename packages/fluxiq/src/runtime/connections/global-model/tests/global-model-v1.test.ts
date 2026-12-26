import {
  computeKnowledgePackDigest,
  contrastiveProofTreeSchema,
  knowledgePackSchema
} from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import {
  AUTH_PORTAL_VALID_PASSCODE,
  SHARED_BENCHMARK_ENVIRONMENT,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark
} from "../../benchmarks/index.ts";
import { groundAttributeText, matchLexicon } from "../../grounding/index.ts";
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import { runSymbolicBenchmarkLoop } from "../../planner/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../planner/tests/shared-l2-pack.ts";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../global-model-v1.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../index.ts";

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

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function rebaseSharedL2Pack(globalPackId: string): KnowledgePack {
  const base = buildSharedBenchmarkDomainPack();
  const payload: KnowledgePackDigestInput = {
    schemaVersion: base.schemaVersion,
    id: base.id,
    version: base.version,
    name: base.name,
    ...(base.description !== undefined ? { description: base.description } : {}),
    layer: base.layer,
    ...(base.environmentId !== undefined ? { environmentId: base.environmentId } : {}),
    ...(base.license !== undefined ? { license: base.license } : {}),
    ...(base.createdAtMs !== undefined ? { createdAtMs: base.createdAtMs } : {}),
    dependsOn: [globalPackId],
    facts: [...base.facts],
    lexicon: [...base.lexicon],
    rules: [...base.rules],
    ...(base.metadata !== undefined ? { metadata: base.metadata } : {})
  };
  return knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });
}

describe("FLUXIQ_GLOBAL_MODEL_V1", () => {
  it("parses cleanly with valid SHA-256 digest, rich Schema.org + OEWN content, and 0 Static Verifier errors", () => {
    const parsed = knowledgePackSchema.parse(FLUXIQ_GLOBAL_MODEL_V1);

    expect(parsed.id).toBe("fluxiq.global-model.v1");
    expect(parsed.layer).toBe("l1_global");
    expect(parsed.digest).toBe(computeKnowledgePackDigest(parsed));
    expect(parsed.digest).toMatch(/^[a-f0-9]{64}$/);

    // Rich compiled counts well above thresholds
    expect(parsed.facts.length).toBeGreaterThan(250);
    expect(parsed.lexicon.length).toBeGreaterThan(50);
    expect(parsed.rules.length).toBeGreaterThanOrEqual(FLUXIQ_GLOBAL_MODEL_V0.rules.length);

    // Real upstream provenance from both Schema.org JSON-LD (Apache-2.0) and OEWN YAML (CC-BY-4.0)
    const schemaFacts = parsed.facts.filter((fact) => fact.source === "schema.org-jsonld");
    const oewnFacts = parsed.facts.filter((fact) => fact.source === "oewn-yaml");
    const schemaLexicon = parsed.lexicon.filter((entry) => entry.source === "schema.org-jsonld");
    const oewnLexicon = parsed.lexicon.filter((entry) => entry.source === "oewn-yaml");

    expect(schemaFacts.length).toBeGreaterThan(150);
    expect(oewnFacts.length).toBeGreaterThan(40);
    expect(schemaLexicon.length).toBeGreaterThan(40);
    expect(oewnLexicon.length).toBeGreaterThan(15);

    expect(schemaFacts.every((fact) => fact.license === "Apache-2.0")).toBe(true);
    expect(oewnFacts.every((fact) => fact.license === "CC-BY-4.0")).toBe(true);

    // Unique IDs across facts, lexicon, and rules
    expect(new Set(parsed.facts.map((fact) => fact.id)).size).toBe(parsed.facts.length);
    expect(new Set(parsed.lexicon.map((entry) => entry.id)).size).toBe(parsed.lexicon.length);
    expect(new Set(parsed.rules.map((rule) => rule.id)).size).toBe(parsed.rules.length);

    // Static Knowledge Verifier passes with 0 errors and 0 shadowed rules
    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V1],
      SHARED_BENCHMARK_ENVIRONMENT,
      { rejectShadowedRules: true }
    );
    expect(verification.ok).toBe(true);
    expect(verification.issues).toHaveLength(0);
  });

  it("supports transitive Schema.org + Open English WordNet taxonomy queries via isSubtypeOf", () => {
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1], SHARED_BENCHMARK_ENVIRONMENT);

    // Schema.org Action & commerce taxonomy chains
    expect(kb.isSubtypeOf("buy_action", "trade_action")).toBe(true);
    expect(kb.isSubtypeOf("buy_action", "action")).toBe(true);
    expect(kb.isSubtypeOf("confirm_action", "communicate_action")).toBe(true);
    expect(kb.isSubtypeOf("confirm_action", "action")).toBe(true);
    expect(kb.isSubtypeOf("discontinued", "item_availability")).toBe(true);
    expect(kb.isSubtypeOf("order_delivered", "order_status")).toBe(true);
    expect(kb.isSubtypeOf("order_cancelled", "order_status")).toBe(true);
    expect(kb.isSubtypeOf("aggregate_offer", "offer")).toBe(true);

    // Open English WordNet noun hypernym chains
    expect(kb.isSubtypeOf("mug", "vessel")).toBe(true);
    expect(kb.isSubtypeOf("mug", "container")).toBe(true);
    expect(kb.isSubtypeOf("mug", "artifact")).toBe(true);
    expect(kb.isSubtypeOf("flask", "bottle")).toBe(true);
    expect(kb.isSubtypeOf("flask", "vessel")).toBe(true);
    expect(kb.isSubtypeOf("flask", "container")).toBe(true);
    expect(kb.isSubtypeOf("flask", "artifact")).toBe(true);
    expect(kb.isSubtypeOf("pitcher", "vessel")).toBe(true);
    expect(kb.isSubtypeOf("tumbler", "container")).toBe(true);
    expect(kb.isSubtypeOf("tote", "bag")).toBe(true);
    expect(kb.isSubtypeOf("tote", "container")).toBe(true);
    expect(kb.isSubtypeOf("sack", "container")).toBe(true);

    // Open English WordNet verb hypernym chains
    expect(kb.isSubtypeOf("procure", "acquire")).toBe(true);
    expect(kb.isSubtypeOf("verify", "confirm")).toBe(true);
    expect(kb.isSubtypeOf("validate", "confirm")).toBe(true);
    expect(kb.isSubtypeOf("discard", "remove")).toBe(true);
    expect(kb.isSubtypeOf("edit", "modify")).toBe(true);

    // Schema.org has_property facts
    const hasPropertyFacts = kb.factsByPredicate.get("has_property") ?? [];
    const hasProperty = (domain: string, prop: string): boolean =>
      hasPropertyFacts.some(
        (fact) =>
          fact.args[0]?.kind === "literal" &&
          fact.args[0].value === domain &&
          fact.args[1]?.kind === "literal" &&
          fact.args[1].value === prop
      );
    expect(hasProperty("offer", "price")).toBe(true);
    expect(hasProperty("offer", "availability")).toBe(true);
    expect(hasProperty("order", "order_number")).toBe(true);
  });

  it("grounds unseen real-world synonyms not covered by v0", () => {
    const v0Lex = FLUXIQ_GLOBAL_MODEL_V0.lexicon;
    const v1Lex = FLUXIQ_GLOBAL_MODEL_V1.lexicon;

    // 1. "Procure" -> absent in v0, grounded as acquire_action in v1 (OEWN)
    expect(matchLexicon("Procure", v0Lex)).toHaveLength(0);
    const procureMatches = matchLexicon("Procure", v1Lex);
    expect(procureMatches.some((m) => m.concept === "acquire_action" && m.polarity === "positive")).toBe(true);

    // 2. "Discard" -> grounded as remove_action (OEWN) as well as remove_item
    const discardMatches = matchLexicon("Discard", v1Lex);
    expect(discardMatches.some((m) => m.concept === "remove_action" && m.polarity === "negative")).toBe(true);

    // 3. "Discontinued" -> grounded as Schema.org discontinued + negates available
    expect(matchLexicon("Discontinued", v0Lex).some((m) => m.concept === "discontinued")).toBe(false);
    const discontinuedObs = groundAttributeText({
      nodeId: "n-item-status",
      attribute: "status",
      text: "Discontinued",
      lexicon: v1Lex
    });
    expect(
      discontinuedObs.some(
        (obs) =>
          obs.predicate === "phrase_concept" &&
          obs.args[1]?.kind === "literal" &&
          obs.args[1].value === "discontinued" &&
          obs.args[2]?.kind === "literal" &&
          obs.args[2].value === "negative"
      )
    ).toBe(true);
    expect(
      discontinuedObs.some(
        (obs) =>
          obs.predicate === "phrase_concept" &&
          obs.args[1]?.kind === "literal" &&
          obs.args[1].value === "available" &&
          obs.args[2]?.kind === "literal" &&
          obs.args[2].value === "negative"
      )
    ).toBe(true);

    // 4. "Vessel" -> absent in v0, grounded as vessel in v1 (OEWN)
    expect(matchLexicon("Vessel", v0Lex)).toHaveLength(0);
    expect(matchLexicon("Vessel", v1Lex).some((m) => m.concept === "vessel")).toBe(true);

    // 5. "Flask" -> absent in v0, grounded as flask in v1 (OEWN)
    expect(matchLexicon("Flask", v0Lex)).toHaveLength(0);
    expect(matchLexicon("Flask", v1Lex).some((m) => m.concept === "flask")).toBe(true);

    // 6. "Verify" -> absent standalone in v0, grounded as verify_action in v1 (OEWN)
    expect(matchLexicon("Verify", v0Lex)).toHaveLength(0);
    expect(
      matchLexicon("Verify", v1Lex).some(
        (m) => m.concept === "verify_action" && m.polarity === "positive"
      )
    ).toBe(true);

    // 7. "Order Delivered" -> Schema.org OrderStatus member
    expect(matchLexicon("Order Delivered", v0Lex).some((m) => m.concept === "order_delivered")).toBe(false);
    expect(
      matchLexicon("Order Delivered", v1Lex).some(
        (m) => m.concept === "order_delivered" && m.polarity === "positive"
      )
    ).toBe(true);
  });

  it("solves all 5 synthetic benchmark environments with FLUXIQ_GLOBAL_MODEL_V1 at 0 LLM calls and <10ms median latency", () => {
    const sharedL2Pack = rebaseSharedL2Pack(FLUXIQ_GLOBAL_MODEL_V1.id);
    const catalogGoal: GoalSpec = {
      id: "purchase-cheapest-available-drinkware",
      kind: "achieve_facts",
      facts: [whenClause(atom("workflow_status", lit("completed")))],
      constraints: [{ field: "available", operator: "eq", value: lit(true) }],
      select: { targetVar: "item", orderBy: "price", direction: "asc" }
    };

    const scenarios: readonly {
      readonly scenario: ReturnType<typeof createCatalogStoreABenchmark>;
      readonly goal: GoalSpec;
      readonly allowLasting: boolean;
    }[] = [
      { scenario: createCatalogStoreABenchmark(), goal: catalogGoal, allowLasting: true },
      { scenario: createCatalogStoreBBenchmark(), goal: catalogGoal, allowLasting: true },
      {
        scenario: createAuthDetourPortalBenchmark(),
        goal: {
          id: "open-restricted-ledger",
          kind: "achieve_facts",
          facts: [whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))],
          inputBindings: {
            targetQuery: "treasury ledger",
            passcode: AUTH_PORTAL_VALID_PASSCODE
          }
        },
        allowLasting: false
      },
      {
        scenario: createFormSubmissionBenchmark(),
        goal: {
          id: "submit-dispatch-request",
          kind: "achieve_facts",
          facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
          inputBindings: {
            requester: "Jordan Vance",
            department: "OPS-42",
            notes: "Deliver to loading dock B"
          }
        },
        allowLasting: false
      },
      {
        scenario: createPaginatedDirectoryBenchmark(),
        goal: {
          id: "extract-and-triage-directory",
          kind: "sequence",
          steps: [
            {
              id: "extract-all-incidents",
              kind: "extract_data",
              fields: ["id", "label", "status", "category"]
            },
            {
              id: "triage-urgent-incident",
              kind: "achieve_facts",
              facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))],
              inputBindings: { targetQuery: "urgent" }
            }
          ]
        },
        allowLasting: false
      }
    ];

    const allDecisionTimingsMs: number[] = [];
    let passedCount = 0;

    for (const { scenario, goal, allowLasting } of scenarios) {
      const verification = verifyKnowledgeBase(
        [FLUXIQ_GLOBAL_MODEL_V1, sharedL2Pack],
        scenario.environment,
        { rejectShadowedRules: true }
      );
      expect(verification.ok).toBe(true);
      expect(verification.issues).toHaveLength(0);

      const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1, sharedL2Pack], scenario.environment);
      const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

      const run = runSymbolicBenchmarkLoop({
        environment: scenario.environment,
        world,
        kb,
        goal,
        allowLasting
      });

      expect(run.status).toBe("achieved");
      expect(world.currentScreen()).toBe(scenario.expectedFinalScreen);
      passedCount += 1;

      for (const step of run.steps) {
        allDecisionTimingsMs.push(step.decisionMs);
        expect(contrastiveProofTreeSchema.safeParse(step.decision.proofTree).success).toBe(true);
      }
    }

    expect(passedCount).toBe(5);
    expect(computeMedian(allDecisionTimingsMs)).toBeLessThan(10);
  });

  it("allows an L2 view_state rule at stratum 3 to verify cleanly against FLUXIQ_GLOBAL_MODEL_V1", () => {
    const stratumOf = (id: string): number | undefined => {
      const rule = FLUXIQ_GLOBAL_MODEL_V1.rules.find((candidate) => candidate.id === id);
      return rule?.kind === "fact" ? rule.stratum : undefined;
    };
    expect(stratumOf("l1.rule.view-blocked-auth-gate")).toBe(4);
    expect(stratumOf("l1.rule.view-blocked-validation-error")).toBe(4);
    expect(stratumOf("l1.rule.workflow-status-completed")).toBe(5);
    expect(stratumOf("l1.rule.workflow-status-blocked")).toBe(5);
    expect(stratumOf("l1.v1.rule.workflow-status-delivered")).toBe(5);
    expect(stratumOf("l1.v1.rule.workflow-status-cancelled")).toBe(5);

    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "test.v1.l2-view-state-stratum3",
      version: "0.1.0",
      name: "test.v1.l2-view-state-stratum3",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V1.id],
      facts: [],
      lexicon: [],
      rules: [
        {
          kind: "fact",
          id: "l2.v1.test.pending-overlay",
          name: "Derive pending overlay flag",
          stratum: 2,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: {
            supportCount: 2,
            distinctContextCount: 1,
            logicalCounterexampleCount: 0,
            environmentFaultCount: 0,
            specificity: 1,
            recencyMs: 0,
            linguisticMatchStrength: 1,
            supportIds: ["test-v1-s3"],
            logicalCounterexampleIds: [],
            source: "test-v1-s3"
          },
          when: [whenClause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("dialog")))],
          assert: atom("pending_overlay"),
          assertTruth: "true",
          enabled: true
        },
        {
          kind: "fact",
          id: "l2.v1.test.view-state-s3",
          name: "Derive view_state at stratum 3",
          stratum: 3,
          layer: "l2_environment",
          evidenceGrade: "validated",
          provenance: {
            supportCount: 2,
            distinctContextCount: 1,
            logicalCounterexampleCount: 0,
            environmentFaultCount: 0,
            specificity: 2,
            recencyMs: 0,
            linguisticMatchStrength: 1,
            supportIds: ["test-v1-s3"],
            logicalCounterexampleIds: [],
            source: "test-v1-s3"
          },
          when: [
            whenClause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("status"))),
            { atom: atom("pending_overlay"), expectedTruth: "unknown" }
          ],
          assert: atom("view_state", lit("auth_gate")),
          assertTruth: "true",
          enabled: true
        }
      ]
    };
    const l2Pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
    const verification = verifyKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V1, l2Pack],
      SHARED_BENCHMARK_ENVIRONMENT,
      { rejectShadowedRules: true }
    );
    expect(verification.ok).toBe(true);
    expect(verification.issues).toEqual([]);
  });
});
