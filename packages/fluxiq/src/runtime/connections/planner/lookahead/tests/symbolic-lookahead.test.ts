import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ConditionClause, FactAtom, FactTerm, KnowledgeFact,
  KnowledgePack, TransitionExpectation, TransitionRule
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../../global-model/index.ts";
import { createFactIndex } from "../../../inference/index.ts";
import { compileKnowledgeBase } from "../../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../../working-memory/index.ts";
import { buildActionKey } from "../../action-spec.ts";
import { extractAndShapeRecords } from "../../extraction-engine.ts";
import { planSymbolicLookahead } from "../index.ts";
import type { LookaheadCandidateAction } from "../index.ts";

function node(nodeId: string): FactTerm {
  return { kind: "nodeId", nodeId };
}

function lit(value: string | number | boolean): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(a: FactAtom, expectedTruth: "true" | "false" | "unknown" = "true"): ConditionClause {
  return { atom: a, expectedTruth };
}

function makeFact(id: string, a: FactAtom, truth: "true" | "false" = "true"): KnowledgeFact {
  return { id, predicate: a.predicate, args: a.args, truth, layer: "l2_environment", evidenceGrade: "observed_fact" };
}

function makeRule(params: {
  readonly id: string;
  readonly action: string;
  readonly targetNodeId?: string;
  readonly when: readonly ConditionClause[];
  readonly expect: readonly TransitionExpectation[];
  readonly safety?: ActionSafetyLevel;
  readonly supportCount?: number;
  readonly logicalCounterexampleCount?: number;
}): TransitionRule {
  return {
    kind: "transition",
    id: params.id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: params.supportCount ?? 9,
      distinctContextCount: 3,
      specificity: params.when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      logicalCounterexampleCount: params.logicalCounterexampleCount ?? 0,
      environmentFaultCount: 0,
      supportIds: [],
      logicalCounterexampleIds: []
    },
    when: [...params.when],
    do: {
      action: params.action,
      ...(params.targetNodeId !== undefined ? { target: node(params.targetNodeId) } : {})
    },
    expect: [...params.expect],
    safety: params.safety ?? "reversible"
  };
}

function makeCandidate(
  rule: TransitionRule,
  baseScore: number,
  extra?: Partial<Pick<LookaheadCandidateAction, "safety" | "lastingAuthorized" | "expectedInfoGainBits" | "targetNodeId">>
): LookaheadCandidateAction {
  const targetNodeId = extra?.targetNodeId ?? (rule.do.target?.kind === "nodeId" ? rule.do.target.nodeId : undefined);
  return {
    rule,
    bindings: {},
    actionKey: buildActionKey(rule.do.action, targetNodeId, {}),
    baseScore,
    ...(targetNodeId !== undefined ? { targetNodeId } : {}),
    ...(extra?.safety !== undefined ? { safety: extra.safety } : {}),
    ...(extra?.lastingAuthorized !== undefined ? { lastingAuthorized: extra.lastingAuthorized } : {}),
    ...(extra?.expectedInfoGainBits !== undefined ? { expectedInfoGainBits: extra.expectedInfoGainBits } : {})
  };
}

function buildTestEnvironment(): Environment {
  return defineEnvironment({
    id: "env_test_lookahead",
    title: "Lookahead Test Environment",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      expanded: { state: true },
      state: { state: true },
      flag: { state: true },
      disabled: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      open_panel: { description: "Open a container panel", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      select_option: { description: "Select an option value", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      confirm_state: { description: "Confirm the current state", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      distract: { description: "Perform a reversible distractor action", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      finalize: { description: "Irreversibly commit changes", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "change" },
      inspect: { description: "Read current state", params: z.object({ target: environmentNodeId() }), returns: "data", explorable: true, repeatable: true }
    },
    guidance: { instructions: "Project bounded symbolic transitions before choosing an action." },
    words: { view: "screen", node: "item" }
  });
}

function compileFixture(params: {
  readonly facts?: readonly KnowledgeFact[];
  readonly rules?: readonly TransitionRule[];
  readonly extraFacts?: readonly KnowledgeFact[];
  readonly environment?: Environment;
  readonly nodes?: readonly { id: string; parentId?: string; attributes?: Record<string, string | number | boolean>; actions?: string[] }[];
}) {
  const environment = params.environment ?? buildTestEnvironment();
  const payload = {
    schemaVersion: "1.0.0" as const,
    id: "test.lookahead.pack",
    version: "0.1.0",
    name: "Lookahead Pack",
    layer: "l2_environment" as const,
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [...(params.facts ?? [])],
    lexicon: [],
    rules: [...(params.rules ?? [])]
  };
  const pack: KnowledgePack = { ...payload, digest: computeKnowledgePackDigest(payload) };
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], environment);
  const workingMemory = ingestEnvironmentView({
    environment,
    view: {
      settled: true,
      context: { stage: "initial" },
      nodes: (params.nodes ?? []).map((entry) => ({
        id: entry.id,
        ref: `ref:${entry.id}`,
        ...(entry.parentId !== undefined ? { parentId: entry.parentId } : {}),
        attributes: { label: entry.id, ...(entry.attributes ?? {}) },
        actions: [...(entry.actions ?? [])]
      }))
    }
  });
  const nodeIds: Record<string, string> = {};
  for (const entry of params.nodes ?? []) {
    for (const [coreId, snapshot] of workingMemory.nodes) {
      if (snapshot.attributes.label === entry.id) {
        nodeIds[entry.id] = coreId;
        break;
      }
    }
  }
  const extraFacts = [...(params.extraFacts ?? [])];
  const factIndex = createFactIndex(kb, workingMemory, extraFacts);
  return { environment, kb, workingMemory, extraFacts, factIndex, nodeIds };
}

function mintNodeMap(
  environment: Environment,
  nodes: readonly { id: string; attributes?: Record<string, string | number | boolean>; actions?: string[] }[]
): Readonly<Record<string, string>> {
  const wm = ingestEnvironmentView({
    environment,
    view: {
      settled: true,
      context: { stage: "initial" },
      nodes: nodes.map((entry) => ({
        id: entry.id,
        ref: `ref:${entry.id}`,
        attributes: { label: entry.id, ...(entry.attributes ?? {}) },
        actions: [...(entry.actions ?? [])]
      }))
    }
  });
  const map: Record<string, string> = {};
  for (const entry of nodes) {
    for (const [coreId, snapshot] of wm.nodes) {
      if (snapshot.attributes.label === entry.id) {
        map[entry.id] = coreId;
        break;
      }
    }
  }
  return map;
}

describe("planner/lookahead planSymbolicLookahead", () => {
  it("prefers a 2-step dependency chain over a higher-scoring 1-step dead end", () => {
    const env = buildTestEnvironment();
    const nodes = [
      { id: "p1", attributes: { role: "panel" }, actions: ["open_panel", "confirm_state"] },
      { id: "d1", attributes: { role: "control" }, actions: ["distract"] }
    ];
    const ids = mintNodeMap(env, nodes);
    const p1 = ids.p1!;
    const d1 = ids.d1!;
    const rOpen = makeRule({
      id: "r_open",
      action: "open_panel",
      targetNodeId: p1,
      when: [clause(atom("panel_closed", node(p1)))],
      expect: [{ kind: "fact", atom: atom("panel_open", node(p1)) }]
    });
    const rConfirm = makeRule({
      id: "r_confirm",
      action: "confirm_state",
      targetNodeId: p1,
      when: [clause(atom("panel_open", node(p1)))],
      expect: [{ kind: "fact", atom: atom("goal_done", node(p1)) }]
    });
    const rDead = makeRule({
      id: "r_dead",
      action: "distract",
      targetNodeId: d1,
      when: [clause(atom("panel_closed", node(p1)))],
      expect: [{ kind: "fact", atom: atom("distractor_seen", node(d1)) }]
    });
    const fixture = compileFixture({
      environment: env,
      facts: [makeFact("f1", atom("panel_closed", node(p1)))],
      rules: [rOpen, rConfirm, rDead],
      nodes
    });

    const result = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("goal_done", node(p1))],
      candidates: [makeCandidate(rDead, 220), makeCandidate(rOpen, 110)],
      budget: { maxDepth: 3, maxExpansions: 32, branchingFactor: 4 },
      nowMs: () => 0
    });

    expect(result.status).toBe("selected");
    expect(result.fastPathUsed).toBe(false);
    expect(result.selectedRuleId).toBe("r_open");
    expect(result.bestTrajectoryGoalTruth).toBe("true");
    expect(result.bestTrajectory.map((s) => s.ruleId)).toEqual(["r_open", "r_confirm"]);
    expect(result.depthReached).toBeGreaterThanOrEqual(2);
    const deadSummary = result.perCandidateLookaheadScore.find((entry) => entry.ruleId === "r_dead");
    const openSummary = result.perCandidateLookaheadScore.find((entry) => entry.ruleId === "r_open");
    expect(openSummary!.lookaheadScore).toBeGreaterThan(deadSummary!.lookaheadScore);
  });

  it("prefers a 3-step chain (open panel -> select option -> achieve goal) over a high-score dead end", () => {
    const env = buildTestEnvironment();
    const nodes = [
      { id: "p1", attributes: { expanded: false }, actions: ["open_panel"] },
      { id: "opt1", attributes: { role: "item" }, actions: ["select_option"] },
      { id: "c1", attributes: { role: "control" }, actions: ["confirm_state"] },
      { id: "d1", attributes: { role: "control" }, actions: ["distract"] }
    ];
    const ids = mintNodeMap(env, nodes);
    const p1 = ids.p1!;
    const opt1 = ids.opt1!;
    const c1 = ids.c1!;
    const d1 = ids.d1!;
    const rOpen = makeRule({
      id: "r1_open",
      action: "open_panel",
      targetNodeId: p1,
      when: [clause(atom("node_attr", node(p1), lit("expanded"), lit(false)))],
      expect: [
        { kind: "attr_changed", target: node(p1), attribute: "expanded", expectedValue: lit(true) },
        { kind: "node_added", nodeVar: "opt", nodePattern: atom("offers_action", { kind: "variable", name: "opt" }, lit("select_option")) }
      ]
    });
    const rSelect = makeRule({
      id: "r2_select",
      action: "select_option",
      targetNodeId: opt1,
      when: [clause(atom("node_attr", node(p1), lit("expanded"), lit(true)))],
      expect: [
        { kind: "fact", atom: atom("option_ready", node(opt1)) },
        { kind: "context_changed", field: "stage", expectedValue: lit("chosen") }
      ]
    });
    const rFinish = makeRule({
      id: "r3_finish",
      action: "confirm_state",
      targetNodeId: c1,
      when: [
        clause(atom("option_ready", node(opt1))),
        clause(atom("context_matches", lit("stage"), lit("chosen")))
      ],
      expect: [{ kind: "fact", atom: atom("target_complete", node(c1)) }]
    });
    const rDead = makeRule({
      id: "r0_dead_end",
      action: "distract",
      targetNodeId: d1,
      when: [clause(atom("node_attr", node(p1), lit("expanded"), lit(false)))],
      expect: [{ kind: "fact", atom: atom("side_note", node(d1)) }]
    });
    const fixture = compileFixture({
      environment: env,
      rules: [rOpen, rSelect, rFinish, rDead],
      nodes
    });

    const result = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goal: {
        kind: "achieve_facts",
        facts: [clause(atom("target_complete", node(c1)))]
      },
      candidates: [makeCandidate(rDead, 500), makeCandidate(rOpen, 90)],
      budget: { maxDepth: 4, maxExpansions: 64, branchingFactor: 6 },
      nowMs: () => 0
    });

    expect(result.status).toBe("selected");
    expect(result.selectedRuleId).toBe("r1_open");
    expect(result.bestTrajectoryGoalTruth).toBe("true");
    expect(result.bestTrajectory.map((step) => step.ruleId)).toEqual(["r1_open", "r2_select", "r3_finish"]);
    expect(result.depthReached).toBeGreaterThanOrEqual(3);
  });

  it("never mutates the base FactIndex during multi-step overlay projection", () => {
    const env = buildTestEnvironment();
    const nodes = [
      { id: "p1", attributes: { state: "closed" }, actions: ["open_panel", "confirm_state"] },
      { id: "old1", attributes: { state: "active" }, actions: [] }
    ];
    const ids = mintNodeMap(env, nodes);
    const p1 = ids.p1!;
    const old1 = ids.old1!;
    const rStep1 = makeRule({
      id: "r_step1",
      action: "open_panel",
      targetNodeId: p1,
      when: [clause(atom("phase", lit("a")))],
      expect: [
        { kind: "fact", atom: atom("phase", lit("b")) },
        { kind: "attr_changed", target: node(p1), attribute: "state", expectedValue: lit("open") },
        { kind: "node_removed", target: node(old1) }
      ]
    });
    const rStep2 = makeRule({
      id: "r_step2",
      action: "confirm_state",
      targetNodeId: p1,
      when: [clause(atom("phase", lit("b")))],
      expect: [{ kind: "fact", atom: atom("goal_reached", lit(true)) }]
    });
    const extraSeed = makeFact("seed_extra", atom("phase", lit("a")));
    const fixture = compileFixture({
      environment: env,
      facts: [makeFact("f_old", atom("node_present", node(old1)))],
      extraFacts: [extraSeed],
      rules: [rStep1, rStep2],
      nodes
    });

    const beforeExtraLen = fixture.factIndex.extraFactsRef.length;
    const beforePhaseA = fixture.factIndex.lookupCandidates(atom("phase", lit("a"))).map((e) => e.id);
    const beforePhaseB = fixture.factIndex.hasAnyAssertions("goal_reached");
    const beforeNodeState = fixture.workingMemory.nodes.get(p1)?.attributes.state;
    const beforeOldExists = fixture.workingMemory.nodes.has(old1);

    const result = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("goal_reached", lit(true))],
      candidates: [makeCandidate(rStep1, 100), makeCandidate(makeRule({
        id: "r_noop",
        action: "distract",
        targetNodeId: p1,
        when: [clause(atom("phase", lit("a")))],
        expect: []
      }), 105)],
      budget: { maxDepth: 3 },
      nowMs: () => 0
    });

    expect(result.bestTrajectoryGoalTruth).toBe("true");
    expect(fixture.factIndex.extraFactsRef.length).toBe(beforeExtraLen);
    expect(fixture.factIndex.lookupCandidates(atom("phase", lit("a"))).map((e) => e.id)).toEqual(beforeExtraLen > 0 ? beforePhaseA : []);
    expect(fixture.factIndex.hasAnyAssertions("goal_reached")).toBe(beforePhaseB);
    expect(fixture.factIndex.lookupCandidates(atom("phase", lit("b")))).toHaveLength(0);
    expect(fixture.workingMemory.nodes.get(p1)?.attributes.state).toBe(beforeNodeState);
    expect(fixture.workingMemory.nodes.has(old1)).toBe(beforeOldExists);
  });

  it("handles attribute replacement, node removal, and truth toggle in overlays", () => {
    const env = buildTestEnvironment();
    const nodes = [
      { id: "p1", attributes: { flag: "on" }, actions: ["open_panel", "select_option"] },
      { id: "temp1", attributes: {}, actions: [] }
    ];
    const ids = mintNodeMap(env, nodes);
    const p1 = ids.p1!;
    const temp1 = ids.temp1!;
    const rFlipOff = makeRule({
      id: "r_off",
      action: "open_panel",
      targetNodeId: p1,
      when: [clause(atom("node_attr", node(p1), lit("flag"), lit("on")))],
      expect: [
        { kind: "attr_changed", target: node(p1), attribute: "flag", expectedValue: lit("off") },
        { kind: "node_removed", target: node(temp1) },
        { kind: "fact", atom: atom("locked", node(p1)), truth: "false" }
      ]
    });
    const rFlipOn = makeRule({
      id: "r_on",
      action: "select_option",
      targetNodeId: p1,
      when: [
        clause(atom("node_attr", node(p1), lit("flag"), lit("off"))),
        clause(atom("node_present", node(temp1)), "false"),
        clause(atom("locked", node(p1)), "false")
      ],
      expect: [
        { kind: "fact", atom: atom("locked", node(p1)), truth: "true" },
        { kind: "fact", atom: atom("toggled_done", node(p1)), truth: "true" }
      ]
    });
    const fixture = compileFixture({
      environment: env,
      facts: [makeFact("f_lock", atom("locked", node(p1)), "true")],
      rules: [rFlipOff, rFlipOn],
      nodes
    });
    const rDead = makeRule({
      id: "r_dead",
      action: "distract",
      targetNodeId: p1,
      when: [],
      expect: []
    });

    const result = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [
        atom("locked", node(p1)),
        atom("toggled_done", node(p1))
      ],
      candidates: [makeCandidate(rDead, 200), makeCandidate(rFlipOff, 100)],
      budget: { maxDepth: 3 },
      nowMs: () => 0
    });

    expect(result.selectedRuleId).toBe("r_off");
    expect(result.bestTrajectoryGoalTruth).toBe("true");
    expect(result.bestTrajectory.map((s) => s.ruleId)).toEqual(["r_off", "r_on"]);
  });

  it("enforces fail-closed lasting safety (blocks unapproved, prefers reversible over approved lasting, respects blockLasting)", () => {
    const env = buildTestEnvironment();
    const nodes = [
      { id: "f1", attributes: {}, actions: ["finalize"] },
      { id: "p1", attributes: {}, actions: ["open_panel", "confirm_state"] }
    ];
    const ids = mintNodeMap(env, nodes);
    const f1 = ids.f1!;
    const p1 = ids.p1!;
    const rLasting = makeRule({
      id: "r_lasting_shortcut",
      action: "finalize",
      targetNodeId: f1,
      when: [],
      expect: [{ kind: "fact", atom: atom("done", node("g1")) }],
      safety: "lasting"
    });
    const rOpen = makeRule({
      id: "r_rev_step1",
      action: "open_panel",
      targetNodeId: p1,
      when: [],
      expect: [{ kind: "fact", atom: atom("ready", node(p1)) }],
      safety: "reversible"
    });
    const rFinish = makeRule({
      id: "r_rev_step2",
      action: "confirm_state",
      targetNodeId: p1,
      when: [clause(atom("ready", node(p1)))],
      expect: [{ kind: "fact", atom: atom("done", node("g1")) }],
      safety: "reversible"
    });
    const fixture = compileFixture({
      environment: env,
      rules: [rLasting, rOpen, rFinish],
      nodes
    });

    // Unapproved lasting action with candidate-level downgrade attempt is STILL blocked monotonically.
    const unapproved = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      environment: fixture.environment,
      goalAtoms: [atom("done", node("g1"))],
      candidates: [
        makeCandidate(rLasting, 900, { safety: "read_only" }),
        makeCandidate(rOpen, 50)
      ]
    });
    expect(unapproved.selectedRuleId).toBe("r_rev_step1");
    expect(unapproved.fastPathUsed).toBe(false);
    expect(unapproved.bestTrajectoryGoalTruth).toBe("true");
    expect(unapproved.bestTrajectory.map((s) => s.ruleId)).toEqual(["r_rev_step1", "r_rev_step2"]);
    expect(unapproved.nodesExpanded).toBeGreaterThanOrEqual(2);
    const safeEntry = unapproved.perCandidateLookaheadScore.find((e) => e.ruleId === "r_rev_step1");
    expect(safeEntry?.projected).toBe(true);
    expect(safeEntry?.goalTruth).toBe("true");
    const blockedEntry = unapproved.perCandidateLookaheadScore.find((e) => e.ruleId === "r_lasting_shortcut");
    expect(blockedEntry?.blockedBySafety).toBe(true);
    expect(blockedEntry?.projected).toBe(false);
    expect(blockedEntry?.safety).toBe("lasting");

    // Approved lasting shortcut is STILL outranked by a reversible path achieving the same goal.
    const approvedWithAlt = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      environment: fixture.environment,
      allowLasting: true,
      goalAtoms: [atom("done", node("g1"))],
      candidates: [makeCandidate(rLasting, 900), makeCandidate(rOpen, 50)]
    });
    expect(approvedWithAlt.selectedRuleId).toBe("r_rev_step1");
    expect(approvedWithAlt.bestTrajectoryGoalTruth).toBe("true");

    // blockLasting overrides allowLasting and lastingAuthorized.
    const allBlocked = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      environment: fixture.environment,
      allowLasting: true,
      blockLasting: true,
      goalAtoms: [atom("done", node("g1"))],
      candidates: [makeCandidate(rLasting, 900, { lastingAuthorized: true })]
    });
    expect(allBlocked.status).toBe("blocked_all_lasting");
    expect(allBlocked.selectedCandidate).toBeUndefined();
    expect(allBlocked.nodesExpanded).toBe(0);

    // Approved lasting IS chosen when it directly achieves the goal and no reversible path succeeds.
    const rDead = makeRule({
      id: "r_dead_only",
      action: "distract",
      targetNodeId: "p1",
      when: [],
      expect: [],
      safety: "reversible"
    });
    const onlyLastingWorks = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      environment: fixture.environment,
      allowLasting: true,
      goalAtoms: [atom("done", node("g1"))],
      candidates: [makeCandidate(rLasting, 100), makeCandidate(rDead, 200)],
      transitionRules: [rLasting, rDead]
    });
    expect(onlyLastingWorks.selectedRuleId).toBe("r_lasting_shortcut");
    expect(onlyLastingWorks.bestTrajectoryGoalTruth).toBe("true");
  });

  it("uses fast path for 0, 1, and high-confidence depth-1 goal-achieving candidates", () => {
    const rDirect = makeRule({
      id: "r_direct",
      action: "confirm_state",
      targetNodeId: "p1",
      when: [],
      expect: [{ kind: "fact", atom: atom("goal_ok", node("p1")) }],
      safety: "reversible",
      supportCount: 9,
      logicalCounterexampleCount: 0
    });
    const rOther = makeRule({
      id: "r_other",
      action: "distract",
      targetNodeId: "p1",
      when: [],
      expect: [],
      safety: "reversible"
    });
    const fixture = compileFixture({
      rules: [rDirect, rOther],
      nodes: [{ id: "p1", attributes: {}, actions: ["confirm_state", "distract"] }]
    });

    const empty = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("goal_ok", node("p1"))],
      candidates: []
    });
    expect(empty.status).toBe("no_candidates");
    expect(empty.fastPathUsed).toBe(true);
    expect(empty.nodesExpanded).toBe(0);

    const single = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("goal_ok", node("p1"))],
      candidates: [makeCandidate(rDirect, 100)]
    });
    expect(single.status).toBe("selected");
    expect(single.fastPathUsed).toBe(true);
    expect(single.fastPathReason).toBe("single_candidate");
    expect(single.nodesExpanded).toBe(0);

    const depth1Fast = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("goal_ok", node("p1"))],
      candidates: [makeCandidate(rDirect, 150), makeCandidate(rOther, 100)]
    });
    expect(depth1Fast.status).toBe("selected");
    expect(depth1Fast.fastPathUsed).toBe(true);
    expect(depth1Fast.fastPathReason).toBe("depth1_goal_high_confidence");
    expect(depth1Fast.nodesExpanded).toBe(1);
    expect(depth1Fast.depthReached).toBe(1);
    expect(depth1Fast.elapsedMs).toBeLessThan(5);
  });

  it("applies optional info-gain bonus only to safe exploratory roots when no goal path exists", () => {
    const rExplore = makeRule({ id: "r_explore", action: "inspect", targetNodeId: "p1", when: [], expect: [], safety: "read_only" });
    const rPlain = makeRule({ id: "r_plain", action: "distract", targetNodeId: "p1", when: [], expect: [], safety: "read_only" });
    const fixture = compileFixture({
      rules: [rExplore, rPlain],
      nodes: [{ id: "p1", attributes: {}, actions: ["inspect", "distract"] }]
    });

    const result = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("unreachable_goal", lit(true))],
      candidates: [
        makeCandidate(rPlain, 150, { expectedInfoGainBits: 0 }),
        makeCandidate(rExplore, 100, { expectedInfoGainBits: 0.9 })
      ],
      budget: { maxDepth: 2 }
    });

    expect(result.bestTrajectoryGoalTruth).toBe("unknown");
    expect(result.selectedRuleId).toBe("r_explore");
    expect(result.perCandidateLookaheadScore[0]!.infoGainBonus).toBeGreaterThan(0);
  });

  it("produces bit-identical output and deterministic tie-breaking across repeated calls", () => {
    const rA = makeRule({ id: "r_alpha", action: "open_panel", targetNodeId: "p1", when: [], expect: [{ kind: "fact", atom: atom("goal_tie", lit(1)) }] });
    const rB = makeRule({ id: "r_beta", action: "open_panel", targetNodeId: "p1", when: [], expect: [{ kind: "fact", atom: atom("goal_tie", lit(1)) }] });
    const fixture = compileFixture({
      rules: [rB, rA],
      nodes: [{ id: "p1", attributes: {}, actions: ["open_panel"] }]
    });
    const fixedClock = () => 1000;
    const input = {
      factIndex: fixture.factIndex,
      goalAtoms: [atom("goal_tie", lit(1))],
      candidates: [makeCandidate(rB, 100), makeCandidate(rA, 100)],
      budget: { maxDepth: 2 },
      nowMs: fixedClock
    };

    const first = planSymbolicLookahead(input);
    const second = planSymbolicLookahead(input);
    const third = planSymbolicLookahead({ ...input, candidates: [makeCandidate(rA, 100), makeCandidate(rB, 100)] });

    expect(first.selectedRuleId).toBe("r_alpha");
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(JSON.stringify(third)).toBe(JSON.stringify(first));
  });

  it("executes a full 64-expansion depth-4 lookahead well under the 50ms CI ceiling", () => {
    const env = buildTestEnvironment();
    const nodes: { id: string; attributes: Record<string, boolean>; actions: string[] }[] = [];
    for (let i = 0; i < 6; i += 1) {
      nodes.push({ id: `b${String(i)}`, attributes: {}, actions: ["open_panel"] });
    }
    const ids = mintNodeMap(env, nodes);
    const rules: TransitionRule[] = [];
    for (let i = 0; i < 6; i += 1) {
      const label = `b${String(i)}`;
      rules.push(makeRule({
        id: `r_branch_${String(i)}`,
        action: "open_panel",
        targetNodeId: ids[label]!,
        when: [],
        expect: [{ kind: "fact", atom: atom(`visited_${String(i)}`, lit(true)) }]
      }));
    }
    const fixture = compileFixture({ environment: env, rules, nodes });
    const candidates = rules.map((r, idx) => makeCandidate(r, 100 - idx));

    const startWall = performance.now();
    const result = planSymbolicLookahead({
      factIndex: fixture.factIndex,
      goalAtoms: [atom("never_reached", lit(true))],
      candidates,
      budget: { maxDepth: 4, maxExpansions: 64, branchingFactor: 4, timeBudgetMs: 5 }
    });
    const wallMs = performance.now() - startWall;

    const warmSamples: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const t0 = performance.now();
      planSymbolicLookahead({
        factIndex: fixture.factIndex,
        goalAtoms: [atom("never_reached", lit(true))],
        candidates,
        budget: { maxDepth: 4, maxExpansions: 64, branchingFactor: 4, timeBudgetMs: 5 }
      });
      warmSamples.push(performance.now() - t0);
    }
    warmSamples.sort((a, b) => a - b);

    // Report exact timing for wave4 report inspection.
    console.info(
      `[perf] 64-exp depth-4 lookahead: coldMs=${wallMs.toFixed(3)}ms elapsedMs=${result.elapsedMs.toFixed(3)}ms warmMedianMs=${warmSamples[2]!.toFixed(3)}ms warmMinMs=${warmSamples[0]!.toFixed(3)}ms warmMaxMs=${warmSamples[4]!.toFixed(3)}ms nodesExpanded=${String(result.nodesExpanded)} depthReached=${String(result.depthReached)} timedOut=${String(result.timedOut)}`
    );

    expect(result.nodesExpanded).toBe(64);
    expect(result.depthReached).toBe(4);
    expect(wallMs).toBeLessThan(50);
  });
});

describe("extraction-engine embedded controlled-vocabulary extraction", () => {
  it("extracts gender, condition, and work_mode from title/subtitle/summary while preserving fail-closed behavior", () => {
    const catalogResult = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "gender", "price", "rating"] },
      payloads: [[
        { title: "Men's Trail Runner", price: "C$ 180.00", rating: "4.5 out of 5" },
        { title: "Women's Trail Runner", price: "C$ 190.00", rating: "4.8 out of 5" }
      ]]
    });
    expect(catalogResult.missingRequiredFields).toEqual([]);
    expect(catalogResult.rows).toEqual([
      { title: "Men's Trail Runner", gender: "Men's", price: "C$ 180.00", rating: "4.5 out of 5" },
      { title: "Women's Trail Runner", gender: "Women's", price: "C$ 190.00", rating: "4.8 out of 5" }
    ]);

    const conditionAndWorkMode = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "condition", "work_mode"] },
      payloads: [[
        { title: "ThinkPad X1 (Open Box)", subtitle: "Remote", condition: null },
        { title: "Latitude 7440", summary: "Refurbished unit, Hybrid role", condition: "" },
        { title: "Desktop Dock - Pre-Owned", description: "On-site pickup" },
        { title: "USB-C Cable - New", subtitle: "In warehouse" }
      ]]
    });
    expect(conditionAndWorkMode.missingRequiredFields).toEqual([]);
    expect(conditionAndWorkMode.rows).toEqual([
      { title: "ThinkPad X1 (Open Box)", condition: "Open Box", work_mode: "Remote" },
      { title: "Latitude 7440", condition: "Refurbished", work_mode: "Hybrid" },
      { title: "Desktop Dock - Pre-Owned", condition: "Pre-Owned", work_mode: "On-site" },
      { title: "USB-C Cable - New", condition: "New", work_mode: null }
    ]);

    const dedicatedWins = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "gender", "location_type"] },
      payloads: [[
        { title: "Men's Trail Jacket", gender: "Unisex", location_type: "Hybrid" },
        { title: "Women's Guide TR", gender: "", location_type: null }
      ]]
    });
    expect(dedicatedWins.rows).toEqual([
      { title: "Men's Trail Jacket", gender: "Unisex", location_type: "Hybrid" },
      { title: "Women's Guide TR", gender: "Women's", location_type: null }
    ]);

    const noMatchFailClosed = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "gender", "price"] },
      payloads: [[
        { title: "Trail Runner", price: "C$ 180.00" },
        { title: "Road Shoe", price: "C$ 160.00" }
      ]]
    });
    expect(noMatchFailClosed.missingRequiredFields).toEqual(["gender"]);
    expect(noMatchFailClosed.rows).toEqual([
      { title: "Trail Runner", gender: null, price: "C$ 180.00" },
      { title: "Road Shoe", gender: null, price: "C$ 160.00" }
    ]);

    const partialNoFabrication = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "gender"] },
      payloads: [[
        { title: "Unisex Pack" },
        { title: "Plain Pack" },
        { title: "Kids Backpack" }
      ]]
    });
    expect(partialNoFabrication.missingRequiredFields).toEqual([]);
    expect(partialNoFabrication.rows).toEqual([
      { title: "Unisex Pack", gender: "Unisex" },
      { title: "Plain Pack", gender: null },
      { title: "Kids Backpack", gender: "Kids" }
    ]);
  });
});
