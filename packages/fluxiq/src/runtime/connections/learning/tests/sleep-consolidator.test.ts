import {
  serializeCanonicalJson,
  type ConnectionRule,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import { describe, expect, it } from "vitest";
import { computeBetaBernoulliReliability } from "../../planner/index.ts";
import {
  consolidateRulesOffline,
  consolidateRulesOfflineAsync,
  detectRulePrivacyViolations
} from "../sleep-consolidator.ts";

function makeTransitionRule(input: {
  readonly id: string;
  readonly action?: string;
  readonly targetVar?: string;
  readonly layer?: TransitionRule["layer"];
  readonly grade?: TransitionRule["evidenceGrade"];
  readonly safety?: TransitionRule["safety"];
  readonly supportCount?: number;
  readonly failures?: number;
  readonly envFaults?: number;
  readonly recencyMs?: number;
  readonly supportIds?: readonly string[];
  readonly extraWhen?: TransitionRule["when"];
  readonly expect?: TransitionRule["expect"];
  readonly when?: TransitionRule["when"];
  readonly doTarget?: TransitionRule["do"]["target"];
}): TransitionRule {
  const targetVar = input.targetVar ?? "$target";
  const action = input.action ?? "activate";
  const targetTerm = input.doTarget ?? { kind: "variable" as const, name: targetVar, valueType: "nodeId" };
  const baseWhen: TransitionRule["when"] = input.when ?? [
    {
      atom: {
        predicate: "offers_action",
        args: [
          { kind: "variable", name: targetVar, valueType: "nodeId" },
          { kind: "literal", value: action }
        ]
      },
      expectedTruth: "true"
    },
    {
      atom: {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: targetVar, valueType: "nodeId" },
          { kind: "literal", value: "role" },
          { kind: "literal", value: "dossier" }
        ]
      },
      expectedTruth: "true"
    },
    ...(input.extraWhen ?? [])
  ];
  return {
    kind: "transition",
    id: input.id,
    layer: input.layer ?? "l2_5_workspace",
    evidenceGrade: input.grade ?? "corroborated",
    provenance: {
      supportCount: input.supportCount ?? 2,
      distinctContextCount: 1,
      logicalCounterexampleCount: input.failures ?? 0,
      environmentFaultCount: input.envFaults ?? 0,
      specificity: baseWhen.length,
      recencyMs: input.recencyMs ?? 1_000,
      linguisticMatchStrength: 0.8,
      supportIds: [...(input.supportIds ?? [`sup_${input.id}`])],
      logicalCounterexampleIds: [],
      source: "learning.anti_unify"
    },
    when: baseWhen,
    do: {
      action,
      target: targetTerm
    },
    expect: input.expect ?? [
      {
        kind: "context_changed",
        field: "screen",
        expectedValue: { kind: "literal", value: "dossier_detail" }
      }
    ],
    safety: input.safety ?? "reversible"
  };
}

function extraAttrClause(targetVar: string, attr: string, value: string): TransitionRule["when"][number] {
  return {
    atom: {
      predicate: "node_attr",
      args: [
        { kind: "variable", name: targetVar, valueType: "nodeId" },
        { kind: "literal", value: attr },
        { kind: "literal", value }
      ]
    },
    expectedTruth: "true"
  };
}

describe("offline sleep-phase rule consolidator", () => {
  it("merges 3 near-duplicate L2.5 rules across 3 distinct contexts into 1 graduated L2 rule", () => {
    const r1 = makeTransitionRule({
      id: "l25.ctx_a",
      supportCount: 2,
      failures: 0,
      envFaults: 3,
      recencyMs: 1_000,
      extraWhen: [extraAttrClause("$target", "label", "Alpha")]
    });
    const r2 = makeTransitionRule({
      id: "l25.ctx_b",
      supportCount: 3,
      failures: 1,
      envFaults: 1,
      recencyMs: 2_500,
      safety: "lasting",
      extraWhen: [extraAttrClause("$target", "label", "Beta")]
    });
    const r3 = makeTransitionRule({
      id: "l25.ctx_c",
      targetVar: "$item",
      supportCount: 2,
      failures: 0,
      recencyMs: 2_000,
      extraWhen: [extraAttrClause("$item", "category", "ops")]
    });

    const report = consolidateRulesOffline({
      rules: [r1, r2, r3],
      contextByRuleId: {
        "l25.ctx_a": "context_a",
        "l25.ctx_b": "context_b",
        "l25.ctx_c": "context_c"
      },
      minDistinctContexts: 3
    });

    expect(report.retainedRules).toHaveLength(0);
    expect(report.prunedRuleIds).toEqual([]);
    expect(report.privacyRejectedRuleIds).toEqual([]);
    expect(report.rolledBackMerges).toEqual([]);
    expect(report.graduatedRules).toHaveLength(1);
    expect(report.mergedGroups).toHaveLength(1);

    const graduated = report.graduatedRules[0] as TransitionRule;
    expect(graduated.kind).toBe("transition");
    expect(graduated.layer).toBe("l2_environment");
    expect(graduated.evidenceGrade).toBe("validated");
    expect(graduated.safety).toBe("lasting");
    expect(graduated.when).toHaveLength(2);
    expect(graduated.provenance.supportCount).toBe(7);
    expect(graduated.provenance.logicalCounterexampleCount).toBe(1);
    expect(graduated.provenance.environmentFaultCount).toBe(4);
    expect(graduated.provenance.distinctContextCount).toBe(3);
    expect(graduated.provenance.recencyMs).toBe(2_500);

    const group = report.mergedGroups[0]!;
    expect(group.graduationStage).toBe("l2_5_to_l2");
    expect(group.sourceRuleIds).toEqual(["l25.ctx_a", "l25.ctx_b", "l25.ctx_c"]);
    expect(group.commonClauseCount).toBe(2);
    expect(group.droppedClauseCount).toBe(3);
    expect(group.mergedSuccesses).toBe(7);
    expect(group.mergedFailures).toBe(1);
    expect(group.mergedReliability).toBe(computeBetaBernoulliReliability(7, 1).posterior);
    expect(report.stats.compressionRatio).toBe(0.3333);
  });

  it("prunes contradicted, refuted, and low-reliability rules while ignoring transient environment faults", () => {
    const lowRel = makeTransitionRule({ id: "r.low_rel", supportCount: 1, failures: 3 });
    const tooContradicted = makeTransitionRule({ id: "r.contradicted", supportCount: 5, failures: 3 });
    const refuted = makeTransitionRule({ id: "r.refuted", grade: "refuted", supportCount: 4, failures: 0 });
    const episodeFailed = makeTransitionRule({ id: "r.ep_fail", supportCount: 2, failures: 0 });
    const faultTolerant = makeTransitionRule({ id: "r.faults_ok", supportCount: 3, failures: 0, envFaults: 20 });

    const report = consolidateRulesOffline({
      rules: [lowRel, tooContradicted, refuted, episodeFailed, faultTolerant],
      episodeStats: [
        { ruleId: "r.ep_fail", successes: 0, failures: 4, contradictions: 4 },
        { ruleId: "r.faults_ok", successes: 1, failures: 0, environmentFaults: 15 }
      ],
      minReliability: 0.5,
      maxContradictions: 2
    });

    expect(report.prunedRuleIds).toEqual(["r.contradicted", "r.ep_fail", "r.low_rel", "r.refuted"]);
    expect(report.retainedRules.map((rule) => rule.id)).toEqual(["r.faults_ok"]);
    expect(report.graduatedRules).toHaveLength(0);
    expect(report.stats.prunedRuleCount).toBe(4);
  });

  it("blocks graduation of rules containing PII, opaque tokens, entity IDs, or secret attribute names", () => {
    const emailRule = makeTransitionRule({
      id: "bad.email",
      extraWhen: [extraAttrClause("$target", "label", "alice@example.com")]
    });
    const phoneRule = makeTransitionRule({
      id: "bad.phone",
      extraWhen: [extraAttrClause("$target", "label", "+1-555-234-5678")]
    });
    const cardRule = makeTransitionRule({
      id: "bad.card",
      extraWhen: [extraAttrClause("$target", "label", "4111-1111-1111-1111")]
    });
    const uuidRule = makeTransitionRule({
      id: "bad.uuid",
      extraWhen: [extraAttrClause("$target", "ref", "550e8400-e29b-41d4-a716-446655440000")]
    });
    const tokenRule = makeTransitionRule({
      id: "bad.token",
      extraWhen: [extraAttrClause("$target", "label", "sess_a1b2c3d4e5f6g7h8")]
    });
    const secretAttrRule = makeTransitionRule({
      id: "bad.secret_attr",
      extraWhen: [extraAttrClause("$target", "api_key", "placeholder")]
    });
    const passwordAttrRule = makeTransitionRule({
      id: "bad.pwd_attr",
      extraWhen: [extraAttrClause("$target", "password", "placeholder")]
    });
    const entityIdRule = makeTransitionRule({
      id: "bad.entity_id",
      doTarget: { kind: "nodeId", nodeId: "btn_42" }
    });
    const clean1 = makeTransitionRule({ id: "clean.1", supportCount: 3 });
    const clean2 = makeTransitionRule({ id: "clean.2", supportCount: 3 });
    const clean3 = makeTransitionRule({ id: "clean.3", supportCount: 3 });

    expect(detectRulePrivacyViolations(emailRule)?.violations).toContain("pii_email");
    expect(detectRulePrivacyViolations(phoneRule)?.violations).toContain("pii_phone");
    expect(detectRulePrivacyViolations(cardRule)?.violations).toContain("pii_card_digits");
    expect(detectRulePrivacyViolations(uuidRule)?.violations).toContain("pii_uuid");
    expect(detectRulePrivacyViolations(tokenRule)?.violations).toContain("pii_opaque_token");
    expect(detectRulePrivacyViolations(secretAttrRule)?.violations).toContain("secret_attribute");
    expect(detectRulePrivacyViolations(passwordAttrRule)?.violations).toContain("secret_attribute");
    expect(detectRulePrivacyViolations(entityIdRule)?.violations).toContain("instance_entity_id");

    const report = consolidateRulesOffline({
      rules: [
        emailRule, phoneRule, cardRule, uuidRule, tokenRule,
        secretAttrRule, passwordAttrRule, entityIdRule,
        clean1, clean2, clean3
      ],
      contextByRuleId: {
        "clean.1": "ctx_1",
        "clean.2": "ctx_2",
        "clean.3": "ctx_3"
      },
      minDistinctContexts: 3
    });

    expect(report.privacyRejectedRuleIds).toEqual([
      "bad.card",
      "bad.email",
      "bad.entity_id",
      "bad.phone",
      "bad.pwd_attr",
      "bad.secret_attr",
      "bad.token",
      "bad.uuid"
    ]);
    expect(report.retainedRules).toHaveLength(0);
    expect(report.graduatedRules).toHaveLength(1);
    const leakedText = serializeCanonicalJson([...report.retainedRules, ...report.graduatedRules]);
    expect(leakedText).not.toContain("alice@example.com");
    expect(leakedText).not.toContain("550e8400-e29b-41d4-a716-446655440000");
    expect(leakedText).not.toContain("api_key");
    expect(leakedText).not.toContain("btn_42");
  });

  it("refuses non-discriminative intersections, single-context clusters, and marks L2->L1.5 tier accurately", () => {
    const onlyOffer = (id: string, attr: string, val: string) =>
      makeTransitionRule({
        id,
        when: [
          {
            atom: {
              predicate: "offers_action",
              args: [
                { kind: "variable", name: "$target", valueType: "nodeId" },
                { kind: "literal", value: "activate" }
              ]
            },
            expectedTruth: "true"
          },
          extraAttrClause("$target", attr, val)
        ]
      });

    const nonDiscrim = consolidateRulesOffline({
      rules: [onlyOffer("nd.1", "label", "One"), onlyOffer("nd.2", "category", "Two")],
      contextByRuleId: { "nd.1": "c1", "nd.2": "c2" }
    });
    expect(nonDiscrim.graduatedRules).toHaveLength(0);
    expect(nonDiscrim.retainedRules).toHaveLength(2);
    expect(nonDiscrim.stats.skippedNonDiscriminativeCount).toBe(1);

    const sameCtx = consolidateRulesOffline({
      rules: [
        makeTransitionRule({ id: "sc.1", supportCount: 3 }),
        makeTransitionRule({ id: "sc.2", supportCount: 3 }),
        makeTransitionRule({ id: "sc.3", supportCount: 3 })
      ],
      contextByRuleId: { "sc.1": "only_one", "sc.2": "only_one", "sc.3": "only_one" }
    });
    expect(sameCtx.graduatedRules).toHaveLength(0);
    expect(sameCtx.retainedRules).toHaveLength(3);

    const l2ToL15 = consolidateRulesOffline({
      rules: [
        makeTransitionRule({ id: "l2.a", layer: "l2_environment", supportCount: 4 }),
        makeTransitionRule({ id: "l2.b", layer: "l2_environment", supportCount: 4 })
      ],
      contextByRuleId: { "l2.a": "env_a", "l2.b": "env_b" }
    });
    expect(l2ToL15.mergedGroups[0]?.graduationStage).toBe("l2_to_l1_5");
    expect(l2ToL15.mergedGroups[0]?.targetTier).toBe("l1_5");
    expect(l2ToL15.graduatedRules[0]?.layer).toBe("l2_environment");
  });

  it("rolls back a bad merge automatically when the regression verifier reports a trace regression", async () => {
    const good1 = makeTransitionRule({ id: "good.1", action: "open_panel", supportCount: 3 });
    const good2 = makeTransitionRule({ id: "good.2", action: "open_panel", supportCount: 3 });
    const bad1 = makeTransitionRule({
      id: "bad.1",
      action: "submit_entry",
      extraWhen: [extraAttrClause("$target", "status", "ready")],
      supportCount: 3
    });
    const bad2 = makeTransitionRule({
      id: "bad.2",
      action: "submit_entry",
      extraWhen: [extraAttrClause("$target", "status", "draft")],
      supportCount: 3
    });

    const syncReport = consolidateRulesOffline({
      rules: [good1, good2, bad1, bad2],
      contextByRuleId: { "good.1": "g1", "good.2": "g2", "bad.1": "b1", "bad.2": "b2" },
      verifyRegression: ({ candidateRule }) => {
        if (candidateRule.kind === "transition" && candidateRule.do.action === "submit_entry") {
          return { ok: true, regressedTraceIds: ["trace_submit_2"], reason: "Lost status guard." };
        }
        return { ok: true, regressedTraceIds: [] };
      }
    });

    expect(syncReport.graduatedRules).toHaveLength(1);
    expect(syncReport.graduatedRules[0]?.evidenceGrade).toBe("promoted");
    expect(syncReport.mergedGroups).toHaveLength(1);
    expect(syncReport.rolledBackMerges).toHaveLength(1);
    expect(syncReport.rolledBackMerges[0]?.regressedTraceIds).toEqual(["trace_submit_2"]);
    expect(syncReport.rolledBackMerges[0]?.sourceRuleIds).toEqual(["bad.1", "bad.2"]);
    expect(syncReport.retainedRules.map((rule) => rule.id)).toEqual(["bad.1", "bad.2"]);
    expect(syncReport.stats.replayChecksExecuted).toBe(2);

    const asyncReport = await consolidateRulesOfflineAsync({
      rules: [good1, good2, bad1, bad2],
      contextByRuleId: { "good.1": "g1", "good.2": "g2", "bad.1": "b1", "bad.2": "b2" },
      verifyRegression: async ({ candidateRule }) => {
        await Promise.resolve();
        if (candidateRule.kind === "transition" && candidateRule.do.action === "submit_entry") {
          return { ok: false, regressedTraceIds: ["trace_submit_2"] };
        }
        return { ok: true };
      }
    });
    expect(asyncReport.graduatedRules.map((r) => r.id)).toEqual(syncReport.graduatedRules.map((r) => r.id));
    expect(asyncReport.rolledBackMerges.map((r) => r.sourceRuleIds)).toEqual([["bad.1", "bad.2"]]);
  });

  it("throws when traceBundles are provided without a verifyRegression callback", () => {
    expect(() =>
      consolidateRulesOffline({
        rules: [],
        traceBundles: [
          {
            formatVersion: 1,
            taskId: "t1",
            environmentId: "env1",
            goal: "open record",
            initialView: { nodes: [], settled: true },
            transitions: []
          }
        ]
      })
    ).toThrow(/missing_verifier/);
  });

  it("produces byte-for-byte deterministic output regardless of input rule order", () => {
    const rules: ConnectionRule[] = [
      makeTransitionRule({ id: "det.c", supportCount: 2, extraWhen: [extraAttrClause("$target", "label", "Three")] }),
      makeTransitionRule({ id: "det.a", supportCount: 3, extraWhen: [extraAttrClause("$target", "label", "One")] }),
      makeTransitionRule({ id: "det.b", supportCount: 4, extraWhen: [extraAttrClause("$target", "label", "Two")] }),
      makeTransitionRule({ id: "det.prune", supportCount: 0, failures: 3 }),
      makeTransitionRule({ id: "det.pii", extraWhen: [extraAttrClause("$target", "label", "bob@example.org")] })
    ];
    const contextByRuleId = { "det.a": "c1", "det.b": "c2", "det.c": "c3" };
    const forward = consolidateRulesOffline({ rules, contextByRuleId, nowMs: 5_000 });
    const reversed = consolidateRulesOffline({ rules: [...rules].reverse(), contextByRuleId, nowMs: 5_000 });
    const shuffled = consolidateRulesOffline({
      rules: [rules[3]!, rules[1]!, rules[4]!, rules[0]!, rules[2]!],
      contextByRuleId,
      nowMs: 5_000
    });

    const canonical = serializeCanonicalJson(forward);
    expect(serializeCanonicalJson(reversed)).toBe(canonical);
    expect(serializeCanonicalJson(shuffled)).toBe(canonical);
  });
});
