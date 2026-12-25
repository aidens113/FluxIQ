import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { ActionSafetyLevel, KnowledgeFact, KnowledgePack } from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { resolveEffectiveSafety } from "../index.ts";

function makeRiskFact(
  id: string,
  actionConcept: string,
  risk: string,
  requiresPermission = false
): KnowledgeFact {
  return {
    id,
    predicate: "action_risk",
    args: [
      { kind: "literal", value: actionConcept },
      { kind: "literal", value: risk },
      { kind: "literal", value: "unit-test" },
      { kind: "literal", value: requiresPermission }
    ],
    layer: "l2_environment",
    evidenceGrade: "validated"
  };
}

function compileWithFacts(facts: readonly KnowledgeFact[], environment?: Environment) {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "test.planner.safety-pack",
    version: "0.1.0",
    name: "Test Safety Pack",
    layer: "l2_environment" as const,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [...facts],
    lexicon: [],
    rules: []
  };
  const pack: KnowledgePack = {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], environment);
}

describe("planner/action-spec resolveEffectiveSafety monotonicity", () => {
  it("preserves declared safety when no environment override or model risk fact exists", () => {
    const kb = compileWithFacts([]);
    const levels: readonly ActionSafetyLevel[] = ["read_only", "reversible", "lasting"];
    for (const level of levels) {
      expect(resolveEffectiveSafety(level, "custom_unclassified_action", undefined, kb)).toBe(level);
    }
  });

  it("upgrades read_only actions when model action_risk declares reversible or lasting risk", () => {
    const kb = compileWithFacts([
      makeRiskFact("risk.ro", "inspect_panel", "read_only", false),
      makeRiskFact("risk.rev", "toggle_filter", "reversible", false),
      makeRiskFact("risk.irrev", "purge_records", "irreversible", false),
      makeRiskFact("risk.high", "transfer_funds", "high_stakes", false),
      makeRiskFact("risk.lasting", "finalize_batch", "lasting", false),
      makeRiskFact("risk.perm", "guarded_read", "read_only", true)
    ]);

    expect(resolveEffectiveSafety("read_only", "inspect_panel", undefined, kb)).toBe("read_only");
    expect(resolveEffectiveSafety("read_only", "toggle_filter", undefined, kb)).toBe("reversible");
    expect(resolveEffectiveSafety("read_only", "purge_records", undefined, kb)).toBe("lasting");
    expect(resolveEffectiveSafety("read_only", "transfer_funds", undefined, kb)).toBe("lasting");
    expect(resolveEffectiveSafety("read_only", "finalize_batch", undefined, kb)).toBe("lasting");
    expect(resolveEffectiveSafety("read_only", "guarded_read", undefined, kb)).toBe("lasting");
  });

  it("never downgrades reversible or lasting declared safety when model action_risk is lower", () => {
    const kb = compileWithFacts([
      makeRiskFact("risk.ro", "edit_draft", "read_only", false),
      makeRiskFact("risk.rev", "submit_record", "reversible", false),
      makeRiskFact("risk.irrev", "delete_record", "irreversible", false),
      makeRiskFact("risk.perm", "confirm_record", "reversible", true),
      {
        id: "alias.edit",
        predicate: "action_alias",
        args: [
          { kind: "literal", value: "quick_edit" },
          { kind: "literal", value: "edit_draft" }
        ],
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ]);

    // reversible + model read_only -> stays reversible (never downgraded)
    expect(resolveEffectiveSafety("reversible", "edit_draft", undefined, kb)).toBe("reversible");
    expect(resolveEffectiveSafety("reversible", "quick_edit", undefined, kb)).toBe("reversible");
    // reversible + model reversible -> stays reversible
    expect(resolveEffectiveSafety("reversible", "submit_record", undefined, kb)).toBe("reversible");
    // reversible + model irreversible or requiresPermission -> upgrades to lasting
    expect(resolveEffectiveSafety("reversible", "delete_record", undefined, kb)).toBe("lasting");
    expect(resolveEffectiveSafety("reversible", "confirm_record", undefined, kb)).toBe("lasting");

    // lasting is never downgraded by any model risk
    expect(resolveEffectiveSafety("lasting", "edit_draft", undefined, kb)).toBe("lasting");
    expect(resolveEffectiveSafety("lasting", "submit_record", undefined, kb)).toBe("lasting");
    expect(resolveEffectiveSafety("lasting", "delete_record", undefined, kb)).toBe("lasting");
  });

  it("always upgrades to lasting when the environment declares the action as lasting", () => {
    const kb = compileWithFacts([makeRiskFact("risk.commit.ro", "commit_order", "read_only", false)]);

    expect(
      resolveEffectiveSafety("read_only", "commit_order", SHARED_BENCHMARK_ENVIRONMENT, kb)
    ).toBe("lasting");
    expect(
      resolveEffectiveSafety("reversible", "commit_order", SHARED_BENCHMARK_ENVIRONMENT, kb)
    ).toBe("lasting");
  });
});
