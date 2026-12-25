import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactRule,
  FactTerm,
  GoalSpec,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack,
  SymbolicObservation,
  TransitionExpectation,
  TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { buildUnificationContext, runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  buildCausalDiffObservations,
  ingestEnvironmentView
} from "../../working-memory/index.ts";
import type { WorkingMemoryState } from "../../working-memory/index.ts";
import {
  DEFAULT_FIELD_PROJECTIONS,
  decideNextSymbolicStep,
  evaluateGoalConstraintsForCandidate,
  evaluateRuleGoalAlignment,
  resolveFieldValueForCandidate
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

function makeProvenance(supportCount: number, specificity = 1) {
  return {
    supportCount,
    distinctContextCount: 2,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity,
    recencyMs: 1_000,
    linguisticMatchStrength: 1,
    supportIds: ["w11-test"],
    logicalCounterexampleIds: [],
    source: "w11-test"
  };
}

function makeTransitionRule(opts: {
  id: string;
  layer?: KnowledgeLayer;
  when: readonly ConditionClause[];
  action: string;
  target: FactTerm;
  expect?: readonly TransitionExpectation[];
  supportCount?: number;
  safety?: "read_only" | "reversible" | "lasting";
}): TransitionRule {
  return {
    kind: "transition",
    id: opts.id,
    name: opts.id,
    layer: opts.layer ?? "l2_environment",
    evidenceGrade: "validated",
    provenance: makeProvenance(opts.supportCount ?? 5, opts.when.length),
    when: [...opts.when],
    do: { action: opts.action, target: opts.target },
    expect: [...(opts.expect ?? [])],
    safety: opts.safety ?? "reversible",
    enabled: true
  };
}

function makeEnvironment() {
  return defineEnvironment({
    id: "w11-neutral-env",
    title: "Wave 11 Neutral Environment",
    runtime: "w11-neutral",
    attributes: {
      role: { weight: 3 },
      label: { weight: 4 },
      status: { state: true },
      price: { state: true }
    },
    identity: { idFrom: ["role", "label"] },
    actions: {
      fill_input: {
        description: "Fill a required input node.",
        params: z.object({ target: environmentNodeId() })
      },
      distract_act: {
        description: "Unrelated action.",
        params: z.object({ target: environmentNodeId() })
      },
      commit_order: {
        description: "Commit the order.",
        params: z.object({ target: environmentNodeId() })
      }
    },
    guidance: {
      instructions: "Complete inputs and commit aligned actions."
    }
  });
}

function appendObservations(
  state: WorkingMemoryState,
  extras: readonly SymbolicObservation[]
): WorkingMemoryState {
  if (extras.length === 0) return state;
  const observations = [...state.observations, ...extras];
  const byPredicate = new Map<string, SymbolicObservation[]>();
  const byNodeId = new Map<string, SymbolicObservation[]>();
  for (const obs of observations) {
    const predList = byPredicate.get(obs.predicate);
    if (predList !== undefined) predList.push(obs);
    else byPredicate.set(obs.predicate, [obs]);
    if (obs.nodeId !== undefined) {
      const nodeList = byNodeId.get(obs.nodeId);
      if (nodeList !== undefined) nodeList.push(obs);
      else byNodeId.set(obs.nodeId, [obs]);
    }
  }
  return {
    ...state,
    observations,
    observationsByPredicate: byPredicate,
    observationsByNodeId: byNodeId
  };
}

function makePack(
  id: string,
  layer: KnowledgeLayer,
  facts: readonly KnowledgeFact[],
  rules: readonly (FactRule | TransitionRule)[]
): KnowledgePack {
  const payload = {
    schemaVersion: "1.0.0" as const,
    id,
    version: "1.0.0",
    name: id,
    layer,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [...facts],
    lexicon: [],
    rules: [...rules]
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

describe("Wave 11 planner field projections and VerbNet causal alignment", () => {
  it("includes default rating and item projections and evaluates constraints over derived and observed facts", () => {
    expect(DEFAULT_FIELD_PROJECTIONS.get("rating")).toEqual({
      fieldName: "rating",
      derivedPredicate: "container_rating",
      argIndex: 1,
      mode: "number"
    });
    expect(DEFAULT_FIELD_PROJECTIONS.get("item")).toEqual({
      fieldName: "item",
      derivedPredicate: "item_label",
      argIndex: 1,
      mode: "string"
    });

    const env = makeEnvironment();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const wm = ingestEnvironmentView({
      environment: env,
      view: {
        settled: true,
        nodes: [
          {
            ref: "item-1",
            attributes: { role: "container", label: "Stoneware Mug", status: "ready" },
            actions: ["commit_order"]
          }
        ]
      },
      lexicon: kb.lexicon,
      groundText: (input) =>
        groundAttributeText({
          nodeId: input.nodeId,
          attribute: input.attribute,
          text: input.text,
          lexicon: kb.lexicon,
          stepIndex: input.stepIndex,
          observedAtMs: input.observedAtMs
        }),
      observedAtMs: 1_000
    });
    const nodeId = [...wm.nodes.keys()][0]!;
    const wmWithLabelObs = appendObservations(wm, [
      {
        id: "obs_item_label",
        predicate: "item_label",
        args: [{ kind: "nodeId", nodeId }, lit("Stoneware Mug")],
        truth: "true",
        stepIndex: 0,
        observedAtMs: 1_000,
        nodeId,
        evidenceGrade: "observed_fact"
      }
    ]);
    const inf = runStratifiedInference({
      kb,
      workingMemory: wmWithLabelObs,
      extraFacts: [
        {
          id: "fact_rating",
          predicate: "container_rating",
          args: [{ kind: "nodeId", nodeId }, lit(4.8), lit(5)],
          layer: "l2_environment",
          evidenceGrade: "validated"
        }
      ]
    });

    const bindings = { item: { kind: "nodeId" as const, nodeId } };
    expect(
      resolveFieldValueForCandidate("rating", bindings, nodeId, { targetVar: "item" }, inf, wmWithLabelObs)
    ).toBe(4.8);
    expect(
      resolveFieldValueForCandidate("item", bindings, nodeId, { targetVar: "item" }, inf, wmWithLabelObs)
    ).toBe("Stoneware Mug");

    expect(
      evaluateGoalConstraintsForCandidate(
        [
          { field: "rating", operator: "gte", value: lit(4.5) },
          { field: "item", operator: "contains", value: lit("mug") }
        ],
        { targetVar: "item" },
        bindings,
        nodeId,
        inf,
        wmWithLabelObs,
        {}
      )
    ).toEqual({ passed: true });
  });

  it("prefers rule.expect and VerbNet action_frame_effect goal-aligned TransitionRules without altering totalScore or layer dominance", () => {
    const env = makeEnvironment();
    const distractor = makeTransitionRule({
      id: "l2.distractor",
      layer: "l2_environment",
      when: [clause(atom("offers_action", v("n", "nodeId"), lit("distract_act")))],
      action: "distract_act",
      target: v("n", "nodeId"),
      expect: [],
      supportCount: 25
    });
    const expectAligned = makeTransitionRule({
      id: "l2.expect_aligned",
      layer: "l2_environment",
      when: [clause(atom("offers_action", v("n", "nodeId"), lit("fill_input")))],
      action: "fill_input",
      target: v("n", "nodeId"),
      expect: [{ kind: "fact", atom: atom("owned", v("n", "nodeId")) }],
      supportCount: 2
    });
    const verbNetAligned = makeTransitionRule({
      id: "l2.verbnet_aligned",
      layer: "l2_environment",
      when: [clause(atom("offers_action", v("n", "nodeId"), lit("commit_order")))],
      action: "commit_order",
      target: v("n", "nodeId"),
      expect: [],
      supportCount: 3
    });
    const negVerbNetRule = makeTransitionRule({
      id: "l2.neg_verbnet",
      layer: "l2_environment",
      when: [clause(atom("offers_action", v("n", "nodeId"), lit("fill_input")))],
      action: "fill_input",
      target: v("n", "nodeId"),
      expect: [],
      supportCount: 1
    });

    const verbNetFacts: KnowledgeFact[] = [
      {
        id: "l1.alias.commit",
        predicate: "action_alias",
        args: [lit("commit_order"), lit("purchase")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "l1.frame.purchase",
        predicate: "action_frame",
        args: [lit("purchase"), lit("purchase.standard")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "l1.effect.owned",
        predicate: "action_frame_effect",
        args: [lit("purchase.standard"), lit("owned"), lit("Item")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "l1.effect.negated",
        predicate: "action_frame_effect",
        args: [lit("purchase.standard"), lit("!has_error"), lit("Item")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ];

    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "ctrl-1",
          attributes: { role: "control", label: "Confirm" },
          actions: ["distract_act", "commit_order"]
        }
      ]
    };

    // Case 1: VerbNet action_frame_effect breaks tie against higher-support distractor.
    const kbVerbNet = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, makePack("pack.vn", "l2_environment", verbNetFacts, [distractor, verbNetAligned])],
      env
    );
    const wm = ingestEnvironmentView({ environment: env, view, observedAtMs: 2_000 });
    const infVerbNet = runStratifiedInference({ kb: kbVerbNet, workingMemory: wm });
    const goalOwned: GoalSpec = {
      id: "goal-owned",
      kind: "achieve_facts",
      facts: [clause(atom("owned", v("x", "nodeId")))]
    };

    const vnDecision = decideNextSymbolicStep({
      kb: kbVerbNet,
      inferenceState: infVerbNet,
      workingMemory: wm,
      goal: goalOwned,
      environment: env,
      nowMs: 2_000
    });
    expect(vnDecision.status).toBe("act");
    expect(vnDecision.action?.action).toBe("commit_order");
    expect(vnDecision.proofTree.winner?.ruleId).toBe("l2.verbnet_aligned");
    // Unchanged SCORE_DIMENSION_WEIGHTS -> distractor still has strictly higher raw totalScore.
    const outranked = vnDecision.proofTree.runnerUps.find((r) => r.ruleId === "l2.distractor");
    expect(outranked?.reason).toBe("outranked");
    expect(outranked?.detail).toContain("goal-aligned");
    expect((outranked?.scoreBreakdown?.totalScore ?? 0) > (vnDecision.proofTree.scoreBreakdown?.totalScore ?? 0)).toBe(true);

    // Case 2: Negated VerbNet `!has_error` aligns with expectedTruth: "false", not positive `has_error`.
    const evalCtx = buildUnificationContext(infVerbNet, wm);
    expect(
      evaluateRuleGoalAlignment(
        negVerbNetRule,
        "commit_order",
        {},
        [clause(atom("has_error", v("x")), "false")],
        evalCtx
      ).frameEffectMatchCount
    ).toBe(1);
    expect(
      evaluateRuleGoalAlignment(
        negVerbNetRule,
        "commit_order",
        {},
        [clause(atom("has_error", v("x")), "true")],
        evalCtx
      ).frameEffectMatchCount
    ).toBe(0);

    // Case 3: Direct rule.expect beats VerbNet-only alignment on the same layer.
    const viewBoth: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "ctrl-2",
          attributes: { role: "control", label: "Proceed" },
          actions: ["distract_act", "fill_input", "commit_order"]
        }
      ]
    };
    const kbBoth = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack("pack.both", "l2_environment", verbNetFacts, [distractor, verbNetAligned, expectAligned])
      ],
      env
    );
    const wmBoth = ingestEnvironmentView({ environment: env, view: viewBoth, observedAtMs: 2_000 });
    const infBoth = runStratifiedInference({ kb: kbBoth, workingMemory: wmBoth });
    const bothDecision = decideNextSymbolicStep({
      kb: kbBoth,
      inferenceState: infBoth,
      workingMemory: wmBoth,
      goal: goalOwned,
      environment: env,
      nowMs: 2_000
    });
    expect(bothDecision.status).toBe("act");
    expect(bothDecision.proofTree.winner?.ruleId).toBe("l2.expect_aligned");

    // Case 4: Higher layer (l3_task) still dominates lower-layer alignment.
    const l3Override = makeTransitionRule({
      id: "l3.task_override",
      layer: "l3_task",
      when: [clause(atom("offers_action", v("n", "nodeId"), lit("distract_act")))],
      action: "distract_act",
      target: v("n", "nodeId"),
      expect: [],
      supportCount: 1
    });
    const kbLayer = compileKnowledgeBase(
      [
        FLUXIQ_GLOBAL_MODEL_V0,
        makePack("pack.layer", "l2_environment", verbNetFacts, [distractor, expectAligned, l3Override])
      ],
      env
    );
    const infLayer = runStratifiedInference({ kb: kbLayer, workingMemory: wmBoth });
    const layerDecision = decideNextSymbolicStep({
      kb: kbLayer,
      inferenceState: infLayer,
      workingMemory: wmBoth,
      goal: goalOwned,
      environment: env,
      nowMs: 2_000
    });
    expect(layerDecision.status).toBe("act");
    expect(layerDecision.proofTree.winner?.ruleId).toBe("l3.task_override");
  });

  it("executes a multi-step 0-LLM symbolic plan combining fuzzy_match, agg_sum, forall_matching, causal diff, and VerbNet alignment", () => {
    const env = makeEnvironment();

    const factRules: FactRule[] = [
      {
        kind: "fact",
        id: "r.req_input",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: makeProvenance(5, 1),
        when: [clause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("required_field")))],
        assert: atom("required_input", v("n", "nodeId")),
        enabled: true
      },
      {
        kind: "fact",
        id: "r.filled_input",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: makeProvenance(5, 2),
        when: [
          clause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("required_field"))),
          clause(atom("node_attr", v("n", "nodeId"), lit("status"), lit("filled")))
        ],
        assert: atom("filled_input", v("n", "nodeId")),
        enabled: true
      },
      {
        kind: "fact",
        id: "r.line_price",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: makeProvenance(5, 2),
        when: [
          clause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("line_item"))),
          clause(atom("node_attr", v("n", "nodeId"), lit("price"), v("p", "number")))
        ],
        assert: atom("cart_price", v("n", "nodeId"), v("p", "number")),
        enabled: true
      },
      {
        kind: "fact",
        id: "r.ready_to_commit",
        stratum: 1,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: makeProvenance(5, 4),
        when: [
          clause(atom("forall_matching", lit("required_input"), lit("filled_input"))),
          clause(atom("agg_sum", lit("cart_price"), lit(1), v("total"))),
          clause(atom("math_eval", lit("lte"), v("total"), lit(50))),
          clause(atom("node_attr", v("btn", "nodeId"), lit("label"), v("lbl", "string"))),
          clause(atom("fuzzy_match", v("lbl", "string"), lit("Add to Basket"), lit(0.65)))
        ],
        assert: atom("ready_commit_target", v("btn", "nodeId"), v("total")),
        enabled: true
      },
      {
        kind: "fact",
        id: "r.diff_confirmed",
        stratum: 1,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: makeProvenance(5, 2),
        when: [
          clause(atom("appeared_node", v("banner", "nodeId"))),
          clause(atom("changed_attr", v("fld", "nodeId"), lit("status"), lit("empty"), lit("filled")))
        ],
        assert: atom("input_transition_verified", v("fld", "nodeId")),
        enabled: true
      }
    ];

    const transitionRules: TransitionRule[] = [
      makeTransitionRule({
        id: "l2.fill_missing",
        when: [
          clause(atom("required_input", v("n", "nodeId"))),
          clause(atom("filled_input", v("n", "nodeId")), "unknown"),
          clause(atom("offers_action", v("n", "nodeId"), lit("fill_input")))
        ],
        action: "fill_input",
        target: v("n", "nodeId"),
        supportCount: 4
      }),
      makeTransitionRule({
        id: "l2.distract_commit",
        when: [
          clause(atom("ready_commit_target", v("btn", "nodeId"), v("total"))),
          clause(atom("input_transition_verified", v("fld", "nodeId"))),
          clause(atom("offers_action", v("btn", "nodeId"), lit("distract_act")))
        ],
        action: "distract_act",
        target: v("btn", "nodeId"),
        supportCount: 40
      }),
      makeTransitionRule({
        id: "l2.commit_aligned",
        when: [
          clause(atom("ready_commit_target", v("btn", "nodeId"), v("total"))),
          clause(atom("input_transition_verified", v("fld", "nodeId"))),
          clause(atom("offers_action", v("btn", "nodeId"), lit("commit_order")))
        ],
        action: "commit_order",
        target: v("btn", "nodeId"),
        supportCount: 3
      })
    ];

    const facts: KnowledgeFact[] = [
      {
        id: "l1.alias.commit",
        predicate: "action_alias",
        args: [lit("commit_order"), lit("purchase")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "l1.frame.purchase",
        predicate: "action_frame",
        args: [lit("purchase"), lit("purchase.standard")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      },
      {
        id: "l1.effect.owned",
        predicate: "action_frame_effect",
        args: [lit("purchase.standard"), lit("owned"), lit("Item")],
        layer: "l1_global",
        evidenceGrade: "promoted"
      }
    ];

    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, makePack("pack.w11.e2e", "l2_environment", facts, [...factRules, ...transitionRules])],
      env
    );
    const goal: GoalSpec = {
      id: "goal-purchase",
      kind: "achieve_facts",
      facts: [clause(atom("owned", v("x", "nodeId")))]
    };

    // Step 0: required field empty -> fills input first.
    const view0: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "fld-1", attributes: { role: "required_field", label: "Address", status: "empty" }, actions: ["fill_input"] },
        { ref: "item-1", attributes: { role: "line_item", label: "Mug", price: 18 }, actions: [] },
        { ref: "item-2", attributes: { role: "line_item", label: "Saucer", price: 12 }, actions: [] },
        { ref: "btn-1", attributes: { role: "control", label: "Add to Bag" }, actions: ["commit_order", "distract_act"] }
      ]
    };
    const wm0 = ingestEnvironmentView({ environment: env, view: view0, viewSequence: 0, observedAtMs: 1_000 });
    const inf0 = runStratifiedInference({ kb, workingMemory: wm0 });
    const dec0 = decideNextSymbolicStep({ kb, inferenceState: inf0, workingMemory: wm0, goal, environment: env, nowMs: 1_000 });
    expect(dec0.status).toBe("act");
    expect(dec0.action?.action).toBe("fill_input");
    expect(inf0.derivedFactsByPredicate.get("ready_commit_target")).toBeUndefined();

    // Step 1: field filled + confirmation banner appeared -> causal diff feeds step 1.
    const view1: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "fld-1", attributes: { role: "required_field", label: "Address", status: "filled" }, actions: ["fill_input"] },
        { ref: "item-1", attributes: { role: "line_item", label: "Mug", price: 18 }, actions: [] },
        { ref: "item-2", attributes: { role: "line_item", label: "Saucer", price: 12 }, actions: [] },
        { ref: "banner-1", attributes: { role: "status_banner", label: "Saved" }, actions: [] },
        { ref: "btn-1", attributes: { role: "control", label: "Add to Bag" }, actions: ["commit_order", "distract_act"] }
      ]
    };
    const rawWm1 = ingestEnvironmentView({ environment: env, view: view1, previous: wm0, observedAtMs: 1_500 });
    expect(rawWm1.diffFromPrevious).toBeDefined();
    const diffObs = buildCausalDiffObservations(rawWm1.diffFromPrevious!, rawWm1.stepIndex, rawWm1.observedAtMs);
    const wm1 = appendObservations(rawWm1, diffObs);
    const inf1 = runStratifiedInference({ kb, workingMemory: wm1 });

    // Verified: agg_sum = 18 + 12 = 30 <= 50, fuzzy_match("Add to Bag", "Add to Basket", 0.65) = true, causal diff verified.
    const readyFacts = inf1.derivedFactsByPredicate.get("ready_commit_target") ?? [];
    expect(readyFacts).toHaveLength(1);
    expect(readyFacts[0]?.args[1]).toEqual(lit(30));
    expect(inf1.derivedFactsByPredicate.get("input_transition_verified")).toHaveLength(1);

    const dec1 = decideNextSymbolicStep({ kb, inferenceState: inf1, workingMemory: wm1, goal, environment: env, nowMs: 1_500 });
    expect(dec1.status).toBe("act");
    expect(dec1.action?.action).toBe("commit_order");
    expect(dec1.proofTree.winner?.ruleId).toBe("l2.commit_aligned");
  });
});
