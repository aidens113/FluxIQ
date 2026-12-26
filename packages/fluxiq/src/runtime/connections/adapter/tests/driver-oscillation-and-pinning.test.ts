import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, FactAtom, FactTerm, GoalSpec,
  KnowledgePack, KnowledgePackDigestInput, RuleProvenance, TransitionRule
} from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { pruneViewToFocusCone } from "../../working-memory/index.ts";
import {
  MAX_PINNED_NEW_VIEW_NODES,
  collectNewlyAddedViewRefs
} from "../driver-repeat-fallback.ts";
import { createSymbolicRepeatGuard, runSymbolicFluxNode } from "../index.ts";

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string): FactTerm => ({ kind: "variable", name });
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom): ConditionClause => ({ atom: factAtom });

const BASE_PROVENANCE: RuleProvenance = {
  supportCount: 10,
  distinctContextCount: 4,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 3,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: ["oscillation-pinning-test"],
  logicalCounterexampleIds: [],
  source: "oscillation-pinning-test"
};

function makeRule(params: {
  readonly id: string;
  readonly when: readonly ConditionClause[];
  readonly action: string;
  readonly target: FactTerm;
  readonly safety?: ActionSafetyLevel;
  readonly supportCount?: number;
}): TransitionRule {
  return {
    kind: "transition",
    id: params.id,
    name: params.id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      ...BASE_PROVENANCE,
      supportCount: params.supportCount ?? 10,
      specificity: params.when.length
    },
    when: [...params.when],
    do: { action: params.action, target: params.target },
    expect: [],
    safety: params.safety ?? "reversible",
    enabled: true
  };
}

function createEnv() {
  return defineEnvironment({
    id: "oscillation-pinning-env",
    title: "Oscillation and Pinning Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      code: { weight: 4, compare: "exact" },
      label: { weight: 4, compare: "text" },
      marker: { weight: 2, compare: "exact" },
      toggleState: { weight: 2, compare: "exact" }
    },
    identity: { idFrom: ["code"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Reversible control activation.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: false
      },
      adjust: {
        description: "Reversible step action accepting a mode param.",
        params: z.object({ target: environmentNodeId(), mode: z.string() }),
        returns: "view",
        explorable: false
      },
      repeat_step: {
        description: "Explicitly repeatable action.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        repeatable: true
      }
    },
    guidance: { instructions: "Operate workspace controls deterministically." },
    words: { view: "workspace", node: "item" }
  });
}

function buildKb(env: ReturnType<typeof createEnv>, id: string, rules: readonly TransitionRule[]) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id,
    version: "0.1.0",
    name: id,
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);
}

function collectRefs(nodes: readonly EnvironmentNode[]): Set<string> {
  const refs = new Set<string>();
  const stack: EnvironmentNode[] = [...nodes];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    refs.add(cur.ref);
    if (cur.children !== undefined) {
      for (const child of cur.children) stack.push(child);
    }
  }
  return refs;
}

describe("collectNewlyAddedViewRefs", () => {
  it("returns visible refs newly present or newly unhidden in breadth-first order and bounds to maxRefs", () => {
    const beforeView: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "root", attributes: { role: "container", code: "root" } },
        { ref: "hidden_before", hidden: true, attributes: { role: "option", code: "hb" } },
        { ref: "existing_child", attributes: { role: "item", code: "ec" } }
      ]
    };
    const afterView: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "root",
          attributes: { role: "container", code: "root" },
          children: [
            {
              ref: "new_container",
              attributes: { role: "group", code: "nc" },
              children: [
                { ref: "new_deep", attributes: { role: "item", code: "nd" } }
              ]
            },
            { ref: "hidden_after", hidden: true, attributes: { role: "item", code: "ha" } },
            { ref: "hidden_before", attributes: { role: "option", code: "hb" } }
          ]
        },
        { ref: "new_sibling", attributes: { role: "option", code: "ns" } },
        { ref: "new_sibling", attributes: { role: "option", code: "ns" } }
      ]
    };

    expect(collectNewlyAddedViewRefs(beforeView, afterView)).toEqual([
      "new_sibling",
      "new_container",
      "hidden_before",
      "new_deep"
    ]);
    expect(collectNewlyAddedViewRefs(beforeView, afterView, 2)).toEqual([
      "new_sibling",
      "new_container"
    ]);
    expect(collectNewlyAddedViewRefs(beforeView, afterView, 0)).toEqual([]);

    const manyNew: EnvironmentNode[] = Array.from({ length: 100 }, (_, i) => ({
      ref: `added_${String(i)}`,
      attributes: { role: "item", code: `a_${String(i)}` }
    }));
    const capped = collectNewlyAddedViewRefs(
      { settled: true, nodes: [] },
      { settled: true, nodes: manyNew }
    );
    expect(capped).toHaveLength(MAX_PINNED_NEW_VIEW_NODES);
    expect(capped[0]).toBe("added_0");
    expect(capped[MAX_PINNED_NEW_VIEW_NODES - 1]).toBe(
      `added_${String(MAX_PINNED_NEW_VIEW_NODES - 1)}`
    );
  });
});

describe("focus-cone newly-revealed-node pinning in runSymbolicFluxNode", () => {
  it("retains all 7 newly revealed option nodes inside a 2,000-node view after activating a disclosure", async () => {
    const env = createEnv();
    const goal: GoalSpec = {
      id: "goal_option_chosen",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("chosen"), lit("yes")))]
    };
    const kb = buildKb(env, "fluxiq.test.pinning.newly-revealed", [
      makeRule({
        id: "r_open_disclosure",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("disclosure"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 40
      }),
      makeRule({
        id: "r_pick_option_7",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("revealed_opt_7"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 20
      })
    ]);

    const fillerBefore: EnvironmentNode[] = Array.from({ length: 1_000 }, (_, i) => ({
      ref: `row_pre_${String(i)}`,
      attributes: { role: "row", code: `pre_${String(i)}`, label: `Entry ${String(i)}` }
    }));
    const fillerAfter: EnvironmentNode[] = Array.from({ length: 999 }, (_, i) => ({
      ref: `row_post_${String(i)}`,
      attributes: { role: "row", code: `post_${String(i)}`, label: `Entry ${String(i + 1_000)}` }
    }));
    const revealedOptions: EnvironmentNode[] = Array.from({ length: 7 }, (_, i) => ({
      ref: `opt_${String(i + 1)}`,
      attributes: {
        role: "option",
        code: `opt_${String(i + 1)}`,
        label: `Choice ${String(i + 1)}`,
        marker: `revealed_opt_${String(i + 1)}`
      },
      actions: ["activate"]
    }));
    const disclosureNode: EnvironmentNode = {
      ref: "ref_disclosure",
      attributes: { role: "control", code: "disc_1", label: "Expand choices", marker: "disclosure" },
      actions: ["activate"]
    };

    const initialView: EnvironmentView = {
      settled: true,
      context: { stage: "initial" },
      nodes: [
        {
          ref: "workspace_root",
          attributes: { role: "main", code: "root" },
          children: [
            disclosureNode,
            {
              ref: "big_collection",
              attributes: { role: "list", code: "big_list" },
              children: [...fillerBefore, ...fillerAfter]
            }
          ]
        }
      ]
    };

    const revealedView: EnvironmentView = {
      settled: true,
      context: { stage: "expanded" },
      nodes: [
        {
          ref: "workspace_root",
          attributes: { role: "main", code: "root" },
          children: [
            {
              ref: "ref_disclosure",
              attributes: { role: "control", code: "disc_1", label: "Expand choices", marker: "opened" },
              actions: ["activate"]
            },
            {
              ref: "big_collection",
              attributes: { role: "list", code: "big_list" },
              children: [...fillerBefore, ...revealedOptions, ...fillerAfter]
            }
          ]
        }
      ]
    };

    // Baseline check: pinning only targetRef drops the 7 newly revealed nodes from the focus cone.
    const unpinnedBaseline = pruneViewToFocusCone(revealedView, {
      goal,
      pinnedNodeIds: ["ref_disclosure"]
    });
    const baselineRefs = collectRefs(unpinnedBaseline.view.nodes);
    const omittedWithoutFix = revealedOptions.filter((n) => !baselineRefs.has(n.ref));
    expect(unpinnedBaseline.mask.pruned).toBe(true);
    expect(omittedWithoutFix).toHaveLength(7);

    // With driver pinning newly added refs, all 7 nodes remain in the pruned focus cone.
    const pinnedResult = pruneViewToFocusCone(revealedView, {
      goal,
      pinnedNodeIds: [
        "ref_disclosure",
        ...collectNewlyAddedViewRefs(initialView, revealedView, MAX_PINNED_NEW_VIEW_NODES)
      ]
    });
    const pinnedRefs = collectRefs(pinnedResult.view.nodes);
    expect(pinnedResult.mask.pruned).toBe(true);
    for (const opt of revealedOptions) {
      expect(pinnedRefs.has(opt.ref)).toBe(true);
    }

    let current: EnvironmentView = initialView;
    const dispatchedRefs: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        if (req.targetRef === "ref_disclosure") {
          current = revealedView;
          return { ok: true, view: current };
        }
        if (req.targetRef === "opt_7") {
          current = {
            settled: true,
            context: { stage: "done", chosen: "yes" },
            nodes: revealedView.nodes
          };
          return { ok: true, view: current };
        }
        return { ok: false, error: `Unexpected target ${String(req.targetRef)}` };
      },
      options: { offlineEngine: false, recordings: false }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.endingCode).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_disclosure", "opt_7"]);
    // Step 1 decides disclosure, step 2 decides opt_7 immediately without widening, step 3 achieves.
    expect(outcome.reasoningDecisions).toBe(3);
  });
});

describe("2-step alternating target oscillation guard", () => {
  it("refuses strict K1 -> K2 -> K1 -> K2 -> K1 across changing states with short_cycle_detected", () => {
    const env = createEnv();
    const guard = createSymbolicRepeatGuard();

    guard.record({
      stepIndex: 0,
      action: "activate",
      targetNodeId: "node_a",
      params: {},
      beforeStateSignature: "s0",
      afterStateSignature: "s1",
      visitedItemIds: new Set(["item_1"])
    });
    guard.record({
      stepIndex: 1,
      action: "activate",
      targetNodeId: "node_b",
      params: {},
      beforeStateSignature: "s1",
      afterStateSignature: "s2",
      visitedItemIds: new Set(["item_1"])
    });
    guard.record({
      stepIndex: 2,
      action: "activate",
      targetNodeId: "node_a",
      params: {},
      beforeStateSignature: "s2",
      afterStateSignature: "s3",
      visitedItemIds: new Set(["item_1"])
    });
    guard.record({
      stepIndex: 3,
      action: "activate",
      targetNodeId: "node_b",
      params: {},
      beforeStateSignature: "s3",
      afterStateSignature: "s4",
      visitedItemIds: new Set(["item_1"])
    });

    const blocked = guard.check({
      environment: env,
      action: "activate",
      targetNodeId: "node_a",
      params: {},
      stateSignature: "s4",
      visitedItemIds: new Set(["item_1"])
    });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.code).toBe("short_cycle_detected");
      expect(blocked.priorStepIndex).toBe(0);
      expect(blocked.reason).toContain("alternating 2-target oscillation");
    }

    // Proposing K2 or an untried K3 is not blocked by the K1->K2->K1->K2->K1 rule.
    expect(
      guard.check({
        environment: env,
        action: "activate",
        targetNodeId: "node_b",
        params: {},
        stateSignature: "s4",
        visitedItemIds: new Set(["item_1"])
      }).allowed
    ).toBe(true);
    expect(
      guard.check({
        environment: env,
        action: "activate",
        targetNodeId: "node_c",
        params: {},
        stateSignature: "s4",
        visitedItemIds: new Set(["item_1"])
      }).allowed
    ).toBe(true);
  });

  it("distinguishes distinct params and respects detectShortCycles: false", () => {
    const env = createEnv();
    const guard = createSymbolicRepeatGuard();
    const guardDisabled = createSymbolicRepeatGuard({ detectShortCycles: false });

    const steps = [
      { stepIndex: 0, mode: "asc", from: "s0", to: "s1" },
      { stepIndex: 1, mode: "desc", from: "s1", to: "s2" },
      { stepIndex: 2, mode: "asc", from: "s2", to: "s3" },
      { stepIndex: 3, mode: "desc", from: "s3", to: "s4" }
    ];
    for (const s of steps) {
      guard.record({
        stepIndex: s.stepIndex,
        action: "adjust",
        targetNodeId: "same_node",
        params: { mode: s.mode },
        beforeStateSignature: s.from,
        afterStateSignature: s.to
      });
      guardDisabled.record({
        stepIndex: s.stepIndex,
        action: "adjust",
        targetNodeId: "same_node",
        params: { mode: s.mode },
        beforeStateSignature: s.from,
        afterStateSignature: s.to
      });
    }

    const blocked = guard.check({
      environment: env,
      action: "adjust",
      targetNodeId: "same_node",
      params: { mode: "asc" },
      stateSignature: "s4"
    });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.code).toBe("short_cycle_detected");

    expect(
      guardDisabled.check({
        environment: env,
        action: "adjust",
        targetNodeId: "same_node",
        params: { mode: "asc" },
        stateSignature: "s4"
      }).allowed
    ).toBe(true);
  });

  it("allows bounded 1-target stepping, repeatable actions, data-returning steps, and visitedItemIds growth while blocking unbounded 1-target non-repeatable loops", () => {
    const env = createEnv();

    // 1-target repeatable transitions across changing states remain allowed indefinitely.
    const repeatableSingleGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 4; i += 1) {
      repeatableSingleGuard.record({
        stepIndex: i,
        action: "repeat_step",
        targetNodeId: "next_ctrl",
        params: {},
        beforeStateSignature: `p${String(i)}`,
        afterStateSignature: `p${String(i + 1)}`
      });
    }
    expect(
      repeatableSingleGuard.check({
        environment: env,
        action: "repeat_step",
        targetNodeId: "next_ctrl",
        params: {},
        stateSignature: "p4"
      }).allowed
    ).toBe(true);

    // 1-target non-repeatable transitions remain allowed below NON_CONTIGUOUS_REPEAT_LIMIT (2 prior),
    // and are blocked once 3+ no-progress repeats accumulate without data or visitedItemIds growth.
    const singleTargetGuard = createSymbolicRepeatGuard();
    for (let i = 0; i < 2; i += 1) {
      singleTargetGuard.record({
        stepIndex: i,
        action: "activate",
        targetNodeId: "next_ctrl",
        params: {},
        beforeStateSignature: `s${String(i)}`,
        afterStateSignature: `s${String(i + 1)}`
      });
    }
    expect(
      singleTargetGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "next_ctrl",
        params: {},
        stateSignature: "s2"
      }).allowed
    ).toBe(true);
    singleTargetGuard.record({
      stepIndex: 2,
      action: "activate",
      targetNodeId: "next_ctrl",
      params: {},
      beforeStateSignature: "s2",
      afterStateSignature: "s3"
    });
    expect(
      singleTargetGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "next_ctrl",
        params: {},
        stateSignature: "s3"
      })
    ).toMatchObject({ allowed: false, code: "short_cycle_detected" });

    // Repeatable incoming action (K1 repeatable).
    const repeatableK1Guard = createSymbolicRepeatGuard();
    repeatableK1Guard.record({ stepIndex: 0, action: "repeat_step", targetNodeId: "a", params: {}, beforeStateSignature: "r0", afterStateSignature: "r1" });
    repeatableK1Guard.record({ stepIndex: 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "r1", afterStateSignature: "r2" });
    repeatableK1Guard.record({ stepIndex: 2, action: "repeat_step", targetNodeId: "a", params: {}, beforeStateSignature: "r2", afterStateSignature: "r3" });
    repeatableK1Guard.record({ stepIndex: 3, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "r3", afterStateSignature: "r4" });
    expect(
      repeatableK1Guard.check({
        environment: env,
        action: "repeat_step",
        targetNodeId: "a",
        params: {},
        stateSignature: "r4"
      }).allowed
    ).toBe(true);

    // Repeatable partner action (K2 repeatable).
    const repeatableK2Guard = createSymbolicRepeatGuard();
    repeatableK2Guard.record({ stepIndex: 0, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "q0", afterStateSignature: "q1" });
    repeatableK2Guard.record({ stepIndex: 1, action: "repeat_step", targetNodeId: "b", params: {}, beforeStateSignature: "q1", afterStateSignature: "q2" });
    repeatableK2Guard.record({ stepIndex: 2, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "q2", afterStateSignature: "q3" });
    repeatableK2Guard.record({ stepIndex: 3, action: "repeat_step", targetNodeId: "b", params: {}, beforeStateSignature: "q3", afterStateSignature: "q4" });
    expect(
      repeatableK2Guard.check({
        environment: env,
        action: "activate",
        targetNodeId: "a",
        params: {},
        stateSignature: "q4"
      }).allowed
    ).toBe(true);

    // Data-returning transition inside the 4-step window.
    const dataGuard = createSymbolicRepeatGuard();
    dataGuard.record({ stepIndex: 0, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "d0", afterStateSignature: "d1" });
    dataGuard.record({ stepIndex: 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "d1", afterStateSignature: "d2", dataReturned: [] });
    dataGuard.record({ stepIndex: 2, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "d2", afterStateSignature: "d3" });
    dataGuard.record({ stepIndex: 3, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "d3", afterStateSignature: "d4" });
    expect(
      dataGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "a",
        params: {},
        stateSignature: "d4"
      }).allowed
    ).toBe(true);

    // Drill-down progress: visitedItemIds grew mid-window.
    const progressMidGuard = createSymbolicRepeatGuard();
    progressMidGuard.record({ stepIndex: 0, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "v0", afterStateSignature: "v1", visitedItemIds: new Set(["item_1"]) });
    progressMidGuard.record({ stepIndex: 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "v1", afterStateSignature: "v2", visitedItemIds: new Set(["item_1", "item_2"]) });
    progressMidGuard.record({ stepIndex: 2, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "v2", afterStateSignature: "v3", visitedItemIds: new Set(["item_1", "item_2"]) });
    progressMidGuard.record({ stepIndex: 3, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "v3", afterStateSignature: "v4", visitedItemIds: new Set(["item_1", "item_2"]) });
    expect(
      progressMidGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "a",
        params: {},
        stateSignature: "v4",
        visitedItemIds: new Set(["item_1", "item_2"])
      }).allowed
    ).toBe(true);

    // Drill-down progress: visitedItemIds grows on the incoming step.
    const progressIncomingGuard = createSymbolicRepeatGuard();
    progressIncomingGuard.record({ stepIndex: 0, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "w0", afterStateSignature: "w1", visitedItemIds: new Set(["item_1"]) });
    progressIncomingGuard.record({ stepIndex: 1, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "w1", afterStateSignature: "w2", visitedItemIds: new Set(["item_1"]) });
    progressIncomingGuard.record({ stepIndex: 2, action: "activate", targetNodeId: "a", params: {}, beforeStateSignature: "w2", afterStateSignature: "w3", visitedItemIds: new Set(["item_1"]) });
    progressIncomingGuard.record({ stepIndex: 3, action: "activate", targetNodeId: "b", params: {}, beforeStateSignature: "w3", afterStateSignature: "w4", visitedItemIds: new Set(["item_1"]) });
    expect(
      progressIncomingGuard.check({
        environment: env,
        action: "activate",
        targetNodeId: "a",
        params: {},
        stateSignature: "w4",
        visitedItemIds: new Set(["item_1", "item_2"])
      }).allowed
    ).toBe(true);
  });

  it("pivots from A -> B -> A -> B oscillation to untried candidate C via repeat-guard fallback and achieves the goal", async () => {
    const env = createEnv();
    const kb = buildKb(env, "fluxiq.test.oscillation.fallback", [
      makeRule({
        id: "r_toggle_a",
        when: [
          clause(atom("node_attr", v("N"), lit("toggleState"), lit("ready_a"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 50
      }),
      makeRule({
        id: "r_toggle_b",
        when: [
          clause(atom("node_attr", v("N"), lit("toggleState"), lit("ready_b"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 40
      }),
      makeRule({
        id: "r_candidate_c",
        when: [
          clause(atom("node_attr", v("N"), lit("marker"), lit("gamma"))),
          clause(atom("offers_action", v("N"), lit("activate")))
        ],
        action: "activate",
        target: v("N"),
        supportCount: 10
      })
    ]);
    const goal: GoalSpec = {
      id: "goal_oscillation_resolved",
      kind: "achieve_facts",
      facts: [clause(atom("context_matches", lit("done"), lit("yes")))]
    };

    const makeView = (tick: number, active: "a" | "b", done: boolean): EnvironmentView => ({
      settled: true,
      context: { tick: String(tick), ...(done ? { done: "yes" } : {}) },
      nodes: [
        {
          ref: "ref_a",
          attributes: {
            role: "control",
            code: "alpha",
            label: "Control A",
            marker: "alpha",
            toggleState: active === "a" ? "ready_a" : "idle"
          },
          actions: ["activate"]
        },
        {
          ref: "ref_b",
          attributes: {
            role: "control",
            code: "beta",
            label: "Control B",
            marker: "beta",
            toggleState: active === "b" ? "ready_b" : "idle"
          },
          actions: ["activate"]
        },
        {
          ref: "ref_c",
          attributes: {
            role: "control",
            code: "gamma",
            label: "Control C",
            marker: "gamma",
            toggleState: "idle"
          },
          actions: ["activate"]
        }
      ]
    });

    let tick = 0;
    let current = makeView(tick, "a", false);
    const dispatchedRefs: string[] = [];

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal,
      getView: () => current,
      dispatch: (req) => {
        dispatchedRefs.push(req.targetRef ?? "");
        tick += 1;
        if (req.targetRef === "ref_a") {
          current = makeView(tick, "b", false);
          return { ok: true, view: current };
        }
        if (req.targetRef === "ref_b") {
          current = makeView(tick, "a", false);
          return { ok: true, view: current };
        }
        if (req.targetRef === "ref_c") {
          current = makeView(tick, "a", true);
          return { ok: true, view: current };
        }
        return { ok: false, error: `Unexpected target ${String(req.targetRef)}` };
      },
      options: { offlineEngine: false, recordings: false }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.endingCode).toBe("achieved");
    expect(dispatchedRefs).toEqual(["ref_a", "ref_b", "ref_a", "ref_b", "ref_c"]);
  });
});
