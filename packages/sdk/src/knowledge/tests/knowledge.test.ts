import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import * as sdkClientEntry from "../../client.ts";
import * as sdkNodeEntry from "../../index.ts";
import {
  defineKnowledgePack,
  diffKnowledgePacks,
  fineTuneKnowledgePack,
  formatKnowledgePackDiff,
  type KnowledgeFineTuneExample,
  type KnowledgeFineTuneTrace,
  type KnowledgePackDraft,
  type KnowledgePackVerificationIssue,
  type KnowledgePackVerifierPort,
  type KnowledgeTeacherPort
} from "../index.ts";

const BASE_PROVENANCE = {
  supportCount: 3,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 2,
  recencyMs: 1_700_000_000_000,
  linguisticMatchStrength: 0.95,
  supportIds: ["obs-1", "obs-2", "obs-3"],
  logicalCounterexampleIds: []
};

function createBaseDraft(): KnowledgePackDraft {
  return {
    schemaVersion: "1.0.0",
    id: "client.inventory-pack",
    version: "1.0.0",
    name: "Inventory Workflow Pack",
    description: "Client knowledge pack for inventory triage workflows.",
    layer: "l2_environment",
    environmentId: "env.inventory",
    license: "Apache-2.0",
    createdAtMs: 1_700_000_000_000,
    facts: [
      {
        id: "fact-b",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "crate" },
          { kind: "literal", value: "container" }
        ],
        layer: "l2_environment",
        evidenceGrade: "promoted"
      },
      {
        id: "fact-a",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "container" },
          { kind: "literal", value: "inventory_unit" }
        ],
        layer: "l2_environment",
        evidenceGrade: "promoted"
      }
    ],
    lexicon: [
      {
        id: "lex-approve",
        concept: "approve_record",
        surfaceForms: ["approve", "confirm"],
        polarity: "positive",
        layer: "l2_environment",
        evidenceGrade: "corroborated"
      }
    ],
    rules: [
      {
        kind: "fact",
        id: "rule-base-ready",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: BASE_PROVENANCE,
        when: [
          {
            atom: {
              predicate: "node_attr",
              args: [
                { kind: "variable", name: "n" },
                { kind: "literal", value: "status" },
                { kind: "literal", value: "pending" }
              ]
            }
          }
        ],
        assert: {
          predicate: "reviewable_item",
          args: [{ kind: "variable", name: "n" }]
        }
      }
    ],
    metadata: { domain: "inventory", tier: 2 }
  };
}

describe("defineKnowledgePack", () => {
  it("validates a draft, strips stale digest, stamps canonical SHA-256 digest, and freezes output", () => {
    const draft = createBaseDraft();
    const withStaleDigest: KnowledgePackDraft = {
      ...draft,
      digest: "not-a-real-digest"
    };

    const pack = defineKnowledgePack(withStaleDigest);
    expect(pack.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(pack.digest).toBe(computeKnowledgePackDigest(pack));

    // Reordering collections and metadata keys yields the exact same canonical digest.
    const reordered = defineKnowledgePack({
      ...draft,
      facts: [...draft.facts].reverse(),
      metadata: { tier: 2, domain: "inventory" }
    });
    expect(reordered.digest).toBe(pack.digest);

    // Output pack is deeply immutable.
    expect(Object.isFrozen(pack)).toBe(true);
    expect(Object.isFrozen(pack.facts)).toBe(true);
    expect(Object.isFrozen(pack.facts[0])).toBe(true);
    expect(() => {
      (pack as { version: string }).version = "9.9.9";
    }).toThrow(TypeError);

    // Mutating caller's input draft does not mutate returned pack.
    draft.facts.pop();
    expect(pack.facts).toHaveLength(2);
  });

  it("rejects invalid drafts via knowledgePackSchema", () => {
    const draft = createBaseDraft();
    expect(() =>
      defineKnowledgePack({
        ...draft,
        version: ""
      })
    ).toThrow();

    expect(() =>
      defineKnowledgePack({
        ...draft,
        unknownExtraField: true
      } as unknown as KnowledgePackDraft)
    ).toThrow();
  });
});

describe("diffKnowledgePacks and formatKnowledgePackDiff", () => {
  it("reports zero changes for canonically identical packs regardless of collection order", () => {
    const before = defineKnowledgePack(createBaseDraft());
    const draft = createBaseDraft();
    const after = defineKnowledgePack({
      ...draft,
      facts: [...draft.facts].reverse()
    });

    const diff = diffKnowledgePacks(before, after);
    expect(diff.hasChanges).toBe(false);
    expect(diff.beforeDigest).toBe(diff.afterDigest);
    expect(diff.facts.added).toEqual([]);
    expect(diff.facts.updated).toEqual([]);
    expect(diff.facts.removed).toEqual([]);

    const formatted = formatKnowledgePackDiff(diff);
    expect(formatted).toContain("KnowledgePack Diff: client.inventory-pack (1.0.0 -> 1.0.0)");
    expect(formatted).toContain("No fact, lexicon, or rule entry changes.");
  });

  it("computes deterministic added, updated, and removed entries across facts, lexicon, and rules", () => {
    const before = defineKnowledgePack(createBaseDraft());
    const after = defineKnowledgePack({
      ...createBaseDraft(),
      version: "1.1.0",
      facts: [
        // fact-a kept unchanged, fact-b updated, fact-c added (sorted order checked below)
        createBaseDraft().facts[1]!,
        {
          ...createBaseDraft().facts[0]!,
          evidenceGrade: "validated"
        },
        {
          id: "fact-c",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "pallet" },
            { kind: "literal", value: "container" }
          ],
          layer: "l2_environment",
          evidenceGrade: "corroborated"
        }
      ],
      lexicon: [
        // lex-approve removed, lex-dispatch added
        {
          id: "lex-dispatch",
          concept: "dispatch_record",
          surfaceForms: ["dispatch", "release"],
          polarity: "positive",
          layer: "l2_environment",
          evidenceGrade: "linguistic_hypothesis"
        }
      ],
      rules: [
        ...createBaseDraft().rules,
        {
          kind: "transition",
          id: "rule-dispatch-item",
          layer: "l2_environment",
          evidenceGrade: "corroborated",
          provenance: BASE_PROVENANCE,
          when: [
            {
              atom: {
                predicate: "reviewable_item",
                args: [{ kind: "variable", name: "n" }]
              }
            }
          ],
          do: {
            action: "dispatch",
            target: { kind: "variable", name: "n" }
          },
          expect: [
            {
              kind: "attr_changed",
              target: { kind: "variable", name: "n" },
              attribute: "status",
              expectedValue: { kind: "literal", value: "dispatched" }
            }
          ],
          safety: "reversible"
        }
      ]
    });

    const diff = diffKnowledgePacks(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.beforeVersion).toBe("1.0.0");
    expect(diff.afterVersion).toBe("1.1.0");
    expect(diff.beforeDigest).not.toBe(diff.afterDigest);

    expect(diff.facts.added.map((item) => item.id)).toEqual(["fact-c"]);
    expect(diff.facts.updated.map((item) => item.id)).toEqual(["fact-b"]);
    expect(diff.facts.removed).toEqual([]);

    expect(diff.lexicon.added.map((item) => item.id)).toEqual(["lex-dispatch"]);
    expect(diff.lexicon.updated).toEqual([]);
    expect(diff.lexicon.removed.map((item) => item.id)).toEqual(["lex-approve"]);

    expect(diff.rules.added.map((item) => item.id)).toEqual(["rule-dispatch-item"]);
    expect(diff.rules.updated).toEqual([]);
    expect(diff.rules.removed).toEqual([]);

    const formatted = formatKnowledgePackDiff(diff);
    expect(formatted).toContain("KnowledgePack Diff: client.inventory-pack (1.0.0 -> 1.1.0)");
    expect(formatted).toContain("Summary: facts (+1 ~1 -0), lexicon (+1 ~0 -1), rules (+1 ~0 -0)");
    expect(formatted).toContain("+ fact-c:");
    expect(formatted).toContain("~ fact-b:");
    expect(formatted).toContain("+ lex-dispatch:");
    expect(formatted).toContain("- lex-approve:");
    expect(formatted).toContain("+ rule-dispatch-item: transition -> dispatch");
  });
});

describe("fineTuneKnowledgePack", () => {
  const sampleExamples: readonly KnowledgeFineTuneExample[] = [
    {
      id: "ex-1",
      description: "Restock low-quantity shelf units.",
      expectedAction: "restock",
      expectedConcepts: ["restock_unit"]
    }
  ];

  const sampleTraces: readonly KnowledgeFineTuneTrace[] = [
    {
      id: "trace-1",
      environmentId: "env.inventory",
      succeeded: true,
      steps: [
        {
          action: "restock",
          targetNodeId: "unit-42",
          outcome: "succeeded"
        }
      ]
    }
  ];

  it("merges valid teacher additions, bumps version, stamps digest, and produces a clean diff", async () => {
    const basePack = defineKnowledgePack(createBaseDraft());
    const proposeSpy = vi.fn<KnowledgeTeacherPort["propose"]>().mockResolvedValue({
      facts: [
        {
          id: "fact-restock",
          predicate: "is_a",
          args: [
            { kind: "literal", value: "bin" },
            { kind: "literal", value: "container" }
          ],
          layer: "l2_environment",
          evidenceGrade: "corroborated"
        }
      ],
      lexicon: [
        {
          id: "lex-restock",
          concept: "restock_unit",
          surfaceForms: ["restock", "replenish"],
          polarity: "positive",
          layer: "l2_environment",
          evidenceGrade: "linguistic_hypothesis"
        }
      ],
      rules: [
        {
          kind: "transition",
          id: "rule-restock",
          layer: "l2_environment",
          evidenceGrade: "hypothesis",
          provenance: BASE_PROVENANCE,
          when: [
            {
              atom: {
                predicate: "reviewable_item",
                args: [{ kind: "variable", name: "n" }]
              }
            }
          ],
          do: {
            action: "restock",
            target: { kind: "variable", name: "n" }
          },
          expect: [
            {
              kind: "attr_changed",
              target: { kind: "variable", name: "n" },
              attribute: "status",
              expectedValue: { kind: "literal", value: "stocked" }
            }
          ],
          safety: "reversible"
        }
      ]
    });

    const result = await fineTuneKnowledgePack({
      basePack,
      nextVersion: "1.1.0",
      environmentId: "env.inventory.v2",
      examples: sampleExamples,
      traces: sampleTraces,
      teacher: { propose: proposeSpy }
    });

    expect(proposeSpy).toHaveBeenCalledTimes(1);
    expect(proposeSpy).toHaveBeenCalledWith({
      basePack,
      examples: sampleExamples,
      traces: sampleTraces,
      environmentId: "env.inventory.v2"
    });

    expect(result.verified).toBe(true);
    expect(result.verificationIssues).toEqual([]);
    expect(result.rejected).toEqual([]);
    expect(result.accepted.facts.map((f) => f.id)).toEqual(["fact-restock"]);
    expect(result.accepted.lexicon.map((l) => l.id)).toEqual(["lex-restock"]);
    expect(result.accepted.rules.map((r) => r.id)).toEqual(["rule-restock"]);

    expect(result.pack.version).toBe("1.1.0");
    expect(result.pack.environmentId).toBe("env.inventory.v2");
    expect(result.pack.digest).toBe(computeKnowledgePackDigest(result.pack));
    expect(result.pack.digest).not.toBe(basePack.digest);

    expect(result.diff.hasChanges).toBe(true);
    expect(result.diff.summary).toEqual({
      factsAdded: 1,
      factsUpdated: 0,
      factsRemoved: 0,
      lexiconAdded: 1,
      lexiconUpdated: 0,
      lexiconRemoved: 0,
      rulesAdded: 1,
      rulesUpdated: 0,
      rulesRemoved: 0
    });
  });

  it("isolates malformed teacher proposals in rejected[] instead of crashing", async () => {
    const basePack = defineKnowledgePack(createBaseDraft());
    const teacher: KnowledgeTeacherPort = {
      propose: () => ({
        facts: [
          { id: "bad-fact", predicate: "is_a", args: [] }, // empty args + missing layer/grade
          {
            id: "good-fact",
            predicate: "part_of",
            args: [
              { kind: "literal", value: "lid" },
              { kind: "literal", value: "crate" }
            ],
            layer: "l2_environment",
            evidenceGrade: "corroborated"
          }
        ],
        lexicon: [
          {
            id: "bad-lexicon",
            concept: "archive",
            surfaceForms: ["archive"],
            polarity: "invalid_polarity",
            layer: "l2_environment",
            evidenceGrade: "hypothesis"
          }
        ],
        rules: [
          { id: "bad-rule", kind: "unknown_kind" },
          "not-even-an-object"
        ]
      })
    };

    const result = await fineTuneKnowledgePack({
      basePack,
      nextVersion: "1.0.1",
      teacher
    });

    expect(result.verified).toBe(true);
    expect(result.accepted.facts.map((f) => f.id)).toEqual(["good-fact"]);
    expect(result.accepted.lexicon).toEqual([]);
    expect(result.accepted.rules).toEqual([]);

    expect(result.rejected).toHaveLength(4);
    expect(result.rejected.map((item) => ({ kind: item.kind, stage: item.stage, id: item.id }))).toEqual([
      { kind: "fact", stage: "schema", id: "bad-fact" },
      { kind: "lexicon", stage: "schema", id: "bad-lexicon" },
      { kind: "rule", stage: "schema", id: "bad-rule" },
      { kind: "rule", stage: "schema", id: undefined }
    ]);
    expect(result.pack.facts.some((fact) => fact.id === "good-fact")).toBe(true);
  });

  it("drops only cyclic or unsafe rules flagged by verifier and re-verifies cleanly", async () => {
    const basePack = defineKnowledgePack(createBaseDraft());

    const goodRule = {
      kind: "transition" as const,
      id: "rule-safe-archive",
      layer: "l2_environment" as const,
      evidenceGrade: "corroborated" as const,
      provenance: BASE_PROVENANCE,
      when: [],
      do: { action: "archive", target: { kind: "variable" as const, name: "n" } },
      expect: [],
      safety: "reversible" as const
    };

    const cyclicRule = {
      kind: "fact" as const,
      id: "rule-cyclic",
      stratum: 1,
      layer: "l2_environment" as const,
      evidenceGrade: "hypothesis" as const,
      provenance: BASE_PROVENANCE,
      when: [
        {
          atom: {
            predicate: "loop_flag",
            args: [{ kind: "variable" as const, name: "n" }]
          }
        }
      ],
      assert: {
        predicate: "loop_flag",
        args: [{ kind: "variable" as const, name: "n" }]
      }
    };

    const unsafeRule = {
      kind: "transition" as const,
      id: "rule-unsafe-secret",
      layer: "l2_environment" as const,
      evidenceGrade: "hypothesis" as const,
      provenance: BASE_PROVENANCE,
      when: [],
      do: { action: "delete_permanently", target: { kind: "variable" as const, name: "n" } },
      expect: [],
      safety: "read_only" as const
    };

    const verifyCalls: string[][] = [];
    const verifier: KnowledgePackVerifierPort = (candidatePack) => {
      const ids = candidatePack.rules.map((r) => r.id);
      verifyCalls.push(ids);

      const issues: KnowledgePackVerificationIssue[] = [];
      if (ids.includes("rule-cyclic")) {
        issues.push({
          code: "fact_rule_cycle",
          severity: "error",
          ruleId: "rule-cyclic",
          predicate: "loop_flag",
          message: "FactRule rule-cyclic depends cyclically on loop_flag."
        });
      }
      if (ids.includes("rule-unsafe-secret")) {
        issues.push({
          code: "safety_violation",
          severity: "error",
          ruleId: "rule-unsafe-secret",
          action: "delete_permanently",
          message: "Action delete_permanently is lasting and cannot be marked read_only."
        });
      }
      return { ok: issues.length === 0, issues };
    };

    const result = await fineTuneKnowledgePack({
      basePack,
      nextVersion: "1.2.0",
      teacher: {
        propose: () => ({
          rules: [goodRule, cyclicRule, unsafeRule]
        })
      },
      verify: verifier
    });

    expect(verifyCalls).toHaveLength(2);
    expect(result.verified).toBe(true);
    expect(result.verificationIssues).toEqual([]);
    expect(result.accepted.rules.map((r) => r.id)).toEqual(["rule-safe-archive"]);
    expect(result.pack.rules.map((r) => r.id)).toEqual(["rule-base-ready", "rule-safe-archive"]);
    expect(result.pack.version).toBe("1.2.0");
    expect(result.pack.digest).toBe(computeKnowledgePackDigest(result.pack));

    expect(result.rejected).toHaveLength(2);
    expect(result.rejected.map((item) => ({ id: item.id, stage: item.stage }))).toEqual([
      { id: "rule-cyclic", stage: "verification" },
      { id: "rule-unsafe-secret", stage: "verification" }
    ]);
    expect(result.rejected[0]?.issues?.[0]?.code).toBe("fact_rule_cycle");
    expect(result.rejected[1]?.issues?.[0]?.code).toBe("safety_violation");
  });

  it("drops a conflicting proposed rule identified via relatedRuleId without mutating base rules", async () => {
    const basePack = defineKnowledgePack(createBaseDraft());
    const conflictingRule = {
      kind: "fact" as const,
      id: "rule-proposed-conflict",
      stratum: 0,
      layer: "l2_environment" as const,
      evidenceGrade: "hypothesis" as const,
      provenance: BASE_PROVENANCE,
      when: [],
      assert: {
        predicate: "reviewable_item",
        args: [{ kind: "literal" as const, value: "all" }]
      }
    };

    const verifier: KnowledgePackVerifierPort = (candidatePack) => {
      const hasConflict = candidatePack.rules.some((r) => r.id === "rule-proposed-conflict");
      if (!hasConflict) {
        return { ok: true, issues: [] };
      }
      return {
        ok: false,
        issues: [
          {
            code: "transition_conflict",
            severity: "error",
            ruleId: "rule-base-ready",
            relatedRuleId: "rule-proposed-conflict",
            message: "Proposed rule conflicts with base rule."
          }
        ]
      };
    };

    const result = await fineTuneKnowledgePack({
      basePack,
      nextVersion: "1.2.1",
      teacher: { propose: () => ({ rules: [conflictingRule] }) },
      verify: verifier
    });

    expect(result.verified).toBe(true);
    expect(result.accepted.rules).toEqual([]);
    expect(result.pack.rules.map((r) => r.id)).toEqual(["rule-base-ready"]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.id).toBe("rule-proposed-conflict");
  });

  it("returns verified: false with exact issues when verification fails outside proposed rules", async () => {
    const basePack = defineKnowledgePack(createBaseDraft());
    const unresolvableIssue: KnowledgePackVerificationIssue = {
      code: "undeclared_attribute",
      severity: "error",
      ruleId: "rule-base-ready",
      attribute: "status",
      message: "Attribute status is not declared on target environment."
    };

    const result = await fineTuneKnowledgePack({
      basePack,
      nextVersion: "1.3.0",
      teacher: { propose: () => ({}) },
      verify: () => ({ ok: false, issues: [unresolvableIssue] })
    });

    expect(result.verified).toBe(false);
    expect(result.verificationIssues).toEqual([unresolvableIssue]);
    expect(result.rejected).toEqual([]);
    expect(result.pack.rules.map((r) => r.id)).toEqual(["rule-base-ready"]);
  });

  it("throws when nextVersion is empty", async () => {
    const basePack = defineKnowledgePack(createBaseDraft());
    await expect(
      fineTuneKnowledgePack({
        basePack,
        nextVersion: "   ",
        teacher: { propose: () => ({}) }
      })
    ).rejects.toThrow(RangeError);
  });
});

describe("SDK entry re-exports", () => {
  it("exports knowledge pack APIs from both @fluxiq/sdk and @fluxiq/sdk/client", () => {
    expect(sdkNodeEntry.defineKnowledgePack).toBe(defineKnowledgePack);
    expect(sdkNodeEntry.diffKnowledgePacks).toBe(diffKnowledgePacks);
    expect(sdkNodeEntry.formatKnowledgePackDiff).toBe(formatKnowledgePackDiff);
    expect(sdkNodeEntry.fineTuneKnowledgePack).toBe(fineTuneKnowledgePack);

    expect(sdkClientEntry.defineKnowledgePack).toBe(defineKnowledgePack);
    expect(sdkClientEntry.diffKnowledgePacks).toBe(diffKnowledgePacks);
    expect(sdkClientEntry.formatKnowledgePackDiff).toBe(formatKnowledgePackDiff);
    expect(sdkClientEntry.fineTuneKnowledgePack).toBe(fineTuneKnowledgePack);
  });
});
