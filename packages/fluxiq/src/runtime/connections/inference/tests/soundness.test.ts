import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  KnowledgeFact,
  KnowledgePack
} from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import {
  compileKnowledgeBase,
  createInMemoryKbQueryProvider
} from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildUnificationContext,
  evaluateConditionClauses,
  runStratifiedInference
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

function clause(
  factAtom: FactAtom,
  expectedTruth?: "true" | "false" | "unknown"
): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function buildSoundnessFixture() {
  const facts: KnowledgeFact[] = [
    {
      id: "fact.subject.mug",
      predicate: "active_subject",
      args: [lit("mug")],
      layer: "l1_global",
      evidenceGrade: "validated"
    },
    {
      id: "fact.blocked.false_entry",
      predicate: "restriction_flag",
      args: [lit("restricted_item")],
      truth: "false",
      layer: "l1_global",
      evidenceGrade: "validated"
    },
    {
      id: "fact.related.mug_coffee",
      predicate: "related_to",
      args: [lit("mug"), lit("coffee")],
      layer: "l1_global",
      evidenceGrade: "hypothesis"
    },
    {
      id: "fact.related.mug_tea",
      predicate: "related_to",
      args: [lit("mug"), lit("tea")],
      layer: "l1_global",
      evidenceGrade: "hypothesis"
    },
    {
      id: "fact.related.mug_ceramic",
      predicate: "related_to",
      args: [lit("mug"), lit("ceramic")],
      layer: "l1_global",
      evidenceGrade: "hypothesis"
    }
  ];

  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "test.inference.soundness",
    version: "1.0.0",
    name: "K3 Soundness Test Pack",
    layer: "l1_global" as const,
    facts,
    lexicon: [],
    rules: []
  };
  const pack: KnowledgePack = {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
  const kb = compileKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT);
  const view: EnvironmentView = {
    settled: true,
    context: { screen: "soundness_check" },
    nodes: [
      {
        ref: "node-1",
        attributes: { role: "item", label: "mug" }
      }
    ]
  };
  const workingMemory = ingestEnvironmentView({
    environment: SHARED_BENCHMARK_ENVIRONMENT,
    view,
    lexicon: kb.lexicon,
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const state = runStratifiedInference({ kb, workingMemory });
  const baseContext = buildUnificationContext(state, workingMemory);

  return { kb, workingMemory, state, baseContext };
}

describe("K3 soundness guard for partial/truncated knowledge slices", () => {
  it("defaults isAtomComplete to true when omitted so full-KB callers stay unchanged", () => {
    const { baseContext } = buildSoundnessFixture();

    const evalResult = evaluateConditionClauses(
      [clause(atom("view_blocked", v("reason", "string")), "unknown")],
      baseContext
    );
    expect(evalResult.truth).toBe("true");
    expect(evalResult.matches).toHaveLength(1);
  });

  it("returns true for expectedTruth: unknown when isAtomComplete returns true", () => {
    const { baseContext } = buildSoundnessFixture();
    const observedAtoms: FactAtom[] = [];

    const evalResult = evaluateConditionClauses(
      [clause(atom("view_blocked", v("reason", "string")), "unknown")],
      {
        ...baseContext,
        isAtomComplete: (checked) => {
          observedAtoms.push(checked);
          return true;
        }
      }
    );

    expect(evalResult.truth).toBe("true");
    expect(evalResult.matches).toHaveLength(1);
    expect(observedAtoms).toEqual([atom("view_blocked", v("reason", "string"))]);
  });

  it("fails closed to unknown when isAtomComplete returns false for a truncated predicate", () => {
    const { baseContext } = buildSoundnessFixture();

    const evalResult = evaluateConditionClauses(
      [clause(atom("view_blocked", v("reason", "string")), "unknown")],
      {
        ...baseContext,
        isAtomComplete: () => false
      }
    );

    expect(evalResult.truth).toBe("unknown");
    expect(evalResult.matches).toEqual([]);
    expect(evalResult.failedConditions).toHaveLength(1);
    expect(evalResult.failedConditions[0]?.atom.predicate).toBe("view_blocked");
  });

  it("passes the substituted atom to isAtomComplete after prior variable bindings", () => {
    const { baseContext } = buildSoundnessFixture();
    const seenAtoms: FactAtom[] = [];

    const completeEval = evaluateConditionClauses(
      [
        clause(atom("active_subject", v("subj", "string"))),
        clause(atom("hidden_hazard", v("subj", "string")), "unknown")
      ],
      {
        ...baseContext,
        isAtomComplete: (checked) => {
          seenAtoms.push(checked);
          const first = checked.args[0];
          return first?.kind === "literal" && first.value === "mug";
        }
      }
    );
    expect(completeEval.truth).toBe("true");
    expect(seenAtoms).toEqual([atom("hidden_hazard", lit("mug"))]);

    const truncatedEval = evaluateConditionClauses(
      [
        clause(atom("active_subject", v("subj", "string"))),
        clause(atom("hidden_hazard", v("subj", "string")), "unknown")
      ],
      {
        ...baseContext,
        isAtomComplete: (checked) => {
          const first = checked.args[0];
          return first?.kind === "literal" && first.value !== "mug";
        }
      }
    );
    expect(truncatedEval.truth).toBe("unknown");
    expect(truncatedEval.matches).toEqual([]);
    expect(truncatedEval.failedConditions).toHaveLength(1);
  });

  it("preserves K3 monotonicity: existing counterexample returns false even when slice is truncated", () => {
    const { baseContext } = buildSoundnessFixture();

    const evalResult = evaluateConditionClauses(
      [clause(atom("restriction_flag", lit("restricted_item")), "unknown")],
      {
        ...baseContext,
        isAtomComplete: () => false
      }
    );
    expect(evalResult.truth).toBe("false");
    expect(evalResult.matches).toEqual([]);
    expect(evalResult.failedConditions).toHaveLength(1);

    // Strong K3 conjunction: unknown AND false === false
    const conjEval = evaluateConditionClauses(
      [
        clause(atom("view_blocked", v("reason", "string")), "unknown"),
        clause(atom("restriction_flag", lit("restricted_item")), "unknown")
      ],
      {
        ...baseContext,
        isAtomComplete: () => false
      }
    );
    expect(conjEval.truth).toBe("false");
  });

  it("integrates directly with SnapshotKnowledgeSlice.isAtomComplete from createInMemoryKbQueryProvider", async () => {
    const { kb, workingMemory } = buildSoundnessFixture();
    const provider = createInMemoryKbQueryProvider(kb);

    const slice = await provider.materializeWorkingSet({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      viewNodeTexts: [{ nodeId: "node-1", attribute: "label", text: "mug" }],
      offeredActions: ["activate"],
      viewContextValues: ["soundness_check"],
      goal: {
        id: "verify-no-blocker",
        kind: "achieve_facts",
        facts: [clause(atom("view_blocked", v("r", "string")), "unknown")]
      },
      budget: { maxAdvisoryFacts: 1, maxActivationHops: 1 }
    });

    const sliceState = runStratifiedInference({ kb: slice.kb, workingMemory });
    const sliceCtx = {
      ...buildUnificationContext(sliceState, workingMemory),
      isAtomComplete: slice.isAtomComplete
    };

    // Exact empty predicate recorded as complete -> expectedTruth: "unknown" returns "true"
    expect(
      evaluateConditionClauses(
        [clause(atom("view_blocked", v("r", "string")), "unknown")],
        sliceCtx
      ).truth
    ).toBe("true");

    // Truncated advisory predicate -> expectedTruth: "unknown" MUST fail closed to "unknown"
    expect(
      evaluateConditionClauses(
        [clause(atom("related_to", lit("mug"), lit("unseen_item")), "unknown")],
        sliceCtx
      ).truth
    ).toBe("unknown");

    await provider.close();
  });
});
