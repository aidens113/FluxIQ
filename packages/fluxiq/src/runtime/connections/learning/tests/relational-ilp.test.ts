import type { SymbolicObservation, TransitionRule } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z
} from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import {
  extractMdlPredicateAbstractions,
  induceRelationalRule,
  type ObservedTransitionSample
} from "../index.ts";

const env = defineEnvironment({
  id: "synthetic-ilp-env",
  title: "Relational ILP Test Environment",
  runtime: "synthetic-ilp-env",
  attributes: {
    role: { weight: 3, compare: "exact" },
    status: { state: true },
    hiddenFlag: { weight: 1, showToModel: false }
  },
  identity: {
    idFrom: ["role"],
    sameNodeAt: 0.7,
    ambiguousWithin: 0.1
  },
  actions: {
    confirm_action: {
      description: "Confirm an active dialog control.",
      params: z.object({ target: environmentNodeId() }),
      returns: "view"
    },
    commit_lasting: {
      description: "Lasting action whose safety must never weaken.",
      params: z.object({ target: environmentNodeId() }),
      returns: "view",
      lasting: "money"
    }
  },
  guidance: { instructions: "Induce safe multi-entity relational guards." },
  words: { view: "state", node: "entity" }
});

function obs(
  id: string,
  predicate: string,
  args: SymbolicObservation["args"]
): SymbolicObservation {
  return {
    id,
    predicate,
    args,
    truth: "true",
    stepIndex: 0,
    observedAtMs: 1_000,
    evidenceGrade: "observed_fact"
  };
}

function makeJoinSample(input: {
  readonly sampleId: string;
  readonly contextKey: string;
  readonly ctrlId: string;
  readonly dlgId: string;
  readonly dlgRole: string;
  readonly dlgState: string;
  readonly aff: string;
  readonly outcome: "matched" | "unexpected" | "transport_error";
  readonly extraObs?: readonly SymbolicObservation[];
}): ObservedTransitionSample {
  return {
    sampleId: input.sampleId,
    contextKey: input.contextKey,
    action: "confirm_action",
    targetNodeId: input.ctrlId,
    beforeObservations: [
      obs(`${input.sampleId}:aff`, "affords", [
        { kind: "nodeId", nodeId: input.ctrlId },
        { kind: "literal", value: input.aff }
      ]),
      obs(`${input.sampleId}:inside`, "inside", [
        { kind: "nodeId", nodeId: input.ctrlId },
        { kind: "nodeId", nodeId: input.dlgId }
      ]),
      obs(`${input.sampleId}:lc`, "lifecycle_state", [
        { kind: "nodeId", nodeId: input.dlgId },
        { kind: "literal", value: input.dlgState }
      ]),
      obs(`${input.sampleId}:role`, "node_attr", [
        { kind: "nodeId", nodeId: input.dlgId },
        { kind: "literal", value: "role" },
        { kind: "literal", value: input.dlgRole }
      ]),
      obs(`${input.sampleId}:hidden`, "node_attr", [
        { kind: "nodeId", nodeId: input.dlgId },
        { kind: "literal", value: "hiddenFlag" },
        { kind: "literal", value: input.outcome === "matched" ? "secret_yes" : "secret_no" }
      ]),
      ...(input.extraObs ?? [])
    ],
    afterObservations: [],
    stateDiff: {
      nodesAdded: [],
      nodesRemoved: [],
      attrsChanged: [],
      contextChanged: [{ field: "screen", previousValue: "dlg", nextValue: "done" }]
    },
    outcome: input.outcome
  };
}

describe("Popper-inspired relational ILP & MDL predicate abstraction", () => {
  it("induces a multi-entity join rule deterministically while stripping unexposed attributes and pruning constraints", () => {
    const positives = [
      makeJoinSample({
        sampleId: "p1",
        contextKey: "c1",
        ctrlId: "ctrl_1",
        dlgId: "dlg_1",
        dlgRole: "dialog",
        dlgState: "active",
        aff: "confirm",
        outcome: "matched",
        extraObs: [
          obs("p1:only_p1", "node_attr", [
            { kind: "nodeId", nodeId: "ctrl_1" },
            { kind: "literal", value: "status" },
            { kind: "literal", value: "variant_a" }
          ])
        ]
      }),
      makeJoinSample({
        sampleId: "p2",
        contextKey: "c2",
        ctrlId: "ctrl_2",
        dlgId: "dlg_2",
        dlgRole: "dialog",
        dlgState: "active",
        aff: "confirm",
        outcome: "matched",
        extraObs: [
          obs("p2:only_p2", "node_attr", [
            { kind: "nodeId", nodeId: "ctrl_2" },
            { kind: "literal", value: "status" },
            { kind: "literal", value: "variant_b" }
          ])
        ]
      })
    ];

    const counterexamples = [
      // Suspended dialog with confirm affordance -> rejects { affords($t, "confirm"), inside($t, $e1), role="dialog" }
      makeJoinSample({
        sampleId: "cex1",
        contextKey: "c3",
        ctrlId: "ctrl_3",
        dlgId: "dlg_3",
        dlgRole: "dialog",
        dlgState: "suspended",
        aff: "confirm",
        outcome: "unexpected"
      }),
      // Active sidebar with confirm affordance -> requires BOTH role="dialog" and lifecycle_state="active"
      makeJoinSample({
        sampleId: "cex2",
        contextKey: "c4",
        ctrlId: "ctrl_4",
        dlgId: "dlg_4",
        dlgRole: "sidebar",
        dlgState: "active",
        aff: "confirm",
        outcome: "unexpected"
      }),
      // Transient fault must be ignored completely
      makeJoinSample({
        sampleId: "fault1",
        contextKey: "c5",
        ctrlId: "ctrl_5",
        dlgId: "dlg_5",
        dlgRole: "dialog",
        dlgState: "active",
        aff: "confirm",
        outcome: "transport_error"
      })
    ];

    const run1 = induceRelationalRule({
      ruleId: "ilp.confirm_active_dialog",
      action: "confirm_action",
      positiveSamples: positives,
      counterexamples,
      environment: env,
      maxBodyLiterals: 4,
      maxVariables: 3
    });
    const run2 = induceRelationalRule({
      ruleId: "ilp.confirm_active_dialog",
      action: "confirm_action",
      positiveSamples: positives,
      counterexamples,
      environment: env,
      maxBodyLiterals: 4,
      maxVariables: 3
    });

    expect(run1.ok).toBe(true);
    expect(run1.ignoredFaultSampleIds).toEqual(["fault1"]);
    expect(run1.bodyClauses).toEqual(run2.bodyClauses);
    expect(run1.rule?.when).toEqual(run2.rule?.when);

    // Must never leak hiddenFlag or emit unknown expectedTruth
    expect(JSON.stringify(run1.rule?.when)).not.toContain("hiddenFlag");
    expect(run1.rule?.when.every((clause) => clause.expectedTruth === "true")).toBe(true);

    // Must contain inside join + lifecycle_state=active + role=dialog
    expect(run1.bodyClauses.some((c) => c.atom.predicate === "inside")).toBe(true);
    expect(
      run1.bodyClauses.some(
        (c) =>
          c.atom.predicate === "lifecycle_state" &&
          c.atom.args[1]?.kind === "literal" &&
          c.atom.args[1].value === "active"
      )
    ).toBe(true);
    expect(
      run1.bodyClauses.some(
        (c) =>
          c.atom.predicate === "node_attr" &&
          c.atom.args[2]?.kind === "literal" &&
          c.atom.args[2].value === "dialog"
      )
    ).toBe(true);

    // Popper constraints must have fired and pruned candidates
    expect(run1.stats.specializationConstraints).toBeGreaterThan(0);
    expect(run1.stats.generalizationConstraints).toBeGreaterThan(0);
    expect(run1.stats.prunedByGeneralization).toBeGreaterThan(0);
  });

  it("never weakens lasting action safety during relational induction", () => {
    const sample = {
      ...makeJoinSample({
        sampleId: "l1",
        contextKey: "lc1",
        ctrlId: "c1",
        dlgId: "d1",
        dlgRole: "dialog",
        dlgState: "active",
        aff: "commit",
        outcome: "matched"
      }),
      action: "commit_lasting"
    };

    const result = induceRelationalRule({
      ruleId: "ilp.lasting",
      action: "commit_lasting",
      positiveSamples: [sample],
      counterexamples: [],
      environment: env,
      minSafety: "read_only"
    });

    expect(result.ok).toBe(true);
    expect(result.rule?.safety).toBe("lasting");

    const raised = induceRelationalRule({
      ruleId: "ilp.raised",
      action: "confirm_action",
      positiveSamples: [
        makeJoinSample({
          sampleId: "r1",
          contextKey: "rc1",
          ctrlId: "c1",
          dlgId: "d1",
          dlgRole: "dialog",
          dlgState: "active",
          aff: "confirm",
          outcome: "matched"
        })
      ],
      counterexamples: [],
      environment: env,
      minSafety: "lasting"
    });
    expect(raised.rule?.safety).toBe("lasting");
  });

  it("mints MDL predicate abstractions strictly when bitsSaved > ruleCost across >= 2 contexts", () => {
    const buildRule = (id: string, targetVar: string, boxVar: string, action: string): TransitionRule => ({
      kind: "transition",
      id,
      layer: "l2_5_workspace",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 2,
        distinctContextCount: 2,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 3,
        recencyMs: 1_000,
        linguisticMatchStrength: 1,
        supportIds: [id],
        logicalCounterexampleIds: [],
        source: "test.mdl"
      },
      when: [
        { atom: { predicate: "affords", args: [{ kind: "variable", name: targetVar }, { kind: "literal", value: "confirm" }] }, expectedTruth: "true" },
        { atom: { predicate: "inside", args: [{ kind: "variable", name: targetVar }, { kind: "variable", name: boxVar }] }, expectedTruth: "true" },
        { atom: { predicate: "lifecycle_state", args: [{ kind: "variable", name: boxVar }, { kind: "literal", value: "active" }] }, expectedTruth: "true" }
      ],
      do: { action, target: { kind: "variable", name: targetVar } },
      expect: [],
      safety: "reversible"
    });

    // 2 rules with 3 clauses: bitsSaved = 2 * 2 * 12 = 48, ruleCost = 12 + 3 * 12 = 48 -> tie -> NOT minted!
    const twoRules = [
      buildRule("r1", "$ctrl", "$dlg", "confirm_action"),
      buildRule("r2", "$target", "$panel", "confirm_action")
    ];
    const tieResult = extractMdlPredicateAbstractions(twoRules);
    expect(tieResult.abstractions).toHaveLength(0);
    expect(tieResult.rejectedForMdl).toBeGreaterThan(0);

    // 3 rules sharing the same context -> rejected by minContexts >= 2
    const sameCtxRules = [
      buildRule("r1", "$a", "$b", "confirm_action"),
      buildRule("r2", "$c", "$d", "confirm_action"),
      buildRule("r3", "$e", "$f", "confirm_action")
    ];
    const sameCtxResult = extractMdlPredicateAbstractions(sameCtxRules, {
      contextByRuleId: new Map([
        ["r1", "single_ctx"],
        ["r2", "single_ctx"],
        ["r3", "single_ctx"]
      ])
    });
    expect(sameCtxResult.abstractions).toHaveLength(0);

    // 3 rules across 3 contexts with renamed variables: bitsSaved=72 > ruleCost=48 -> minted!
    const threeRules = sameCtxRules;
    const minted = extractMdlPredicateAbstractions(threeRules);
    expect(minted.abstractions).toHaveLength(1);
    const abs = minted.abstractions[0]!;
    expect(abs.bitsSaved).toBe(72);
    expect(abs.ruleCost).toBe(48);
    expect(abs.netBitsSaved).toBe(24);
    expect(abs.distinctContextCount).toBe(3);
    expect(abs.rule.kind).toBe("fact");
    expect(abs.rule.when).toHaveLength(3);
    expect(abs.rule.stratum).toBe(1);
  });
});
