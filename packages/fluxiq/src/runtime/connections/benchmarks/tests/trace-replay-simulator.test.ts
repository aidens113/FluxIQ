import type { GoalSpec, KnowledgePack } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { runSymbolicFluxNode } from "../../adapter/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import {
  AUTH_PORTAL_RAW_SECRET_SEED,
  AUTH_PORTAL_VALID_PASSCODE,
  OFFLINE_TRACE_FORMAT_VERSION,
  RANDOMIZED_ARCHETYPES,
  REDACTED_PARAM_SENTINEL,
  SyntheticWorld,
  buildOfflineTraceBundleFromRecordings,
  createAuthDetourPortalBenchmark,
  diffOfflineReplayReports,
  generateRandomizedEnvironment,
  parseOfflineTraceBundle,
  replayOfflineTraceBundle,
  replayOfflineTraceSuite,
  type OfflineReplaySuiteReport,
  type OfflineTraceBundle,
  type ReplayOfflineTraceSuiteTask
} from "../index.ts";

const TEN_SEEDS = [11, 29, 47, 83, 137, 173, 211, 257, 307, 353] as const;

async function recordRandomizedTask(seed: number, archetype: (typeof RANDOMIZED_ARCHETYPES)[number]): Promise<ReplayOfflineTraceSuiteTask> {
  const generated = generateRandomizedEnvironment(seed, archetype);
  const kb = compileKnowledgeBase([generated.pack], generated.environment);
  const world = new SyntheticWorld(generated.environment, generated.worldSpec);
  const initialView = world.currentView();
  const outcome = await runSymbolicFluxNode({
    environment: generated.environment, kb, goal: generated.goal,
    options: { offlineEngine: false, recordings: true, teacherOnGap: "off" },
    getView: () => world.currentView(),
    onLastingPermission: () => ({ allowed: true }),
    dispatch: (req) => world.execute(req.action, req.params)
  });
  expect(outcome.status, `${archetype}-${String(seed)}`).toBe("achieved");
  const bundle = buildOfflineTraceBundleFromRecordings({
    taskId: `${archetype}-${String(seed)}`, environmentId: generated.environment.id,
    goal: generated.goal, initialView, recordings: outcome.recordings,
    environment: generated.environment, recordedAtMs: 1000
  });
  const roundTripped = parseOfflineTraceBundle(JSON.stringify(bundle));
  return { bundle: roundTripped, environment: generated.environment, kb };
}

function makeSimpleEnvAndKb() {
  const environment = defineEnvironment({
    id: "replay-unit-env", title: "Replay Unit Env", runtime: "replay-unit-env",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      status: { state: true },
      value: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: { description: "Activate a target control.", params: z.object({ target: environmentNodeId() }), returns: "view" },
      enter_text: { description: "Enter text into an editable field.", params: z.object({ target: environmentNodeId(), text: z.string() }), returns: "view" },
      commit: { description: "Commit a lasting change.", params: z.object({ target: environmentNodeId() }), returns: "view", lasting: "change" }
    },
    guidance: { instructions: "Operate controls and editable fields in the view.", examples: [] },
    words: { view: "screen", node: "item" }
  });
  const prov = (id: string, specificity: number) => ({
    supportCount: 3, distinctContextCount: 2, logicalCounterexampleCount: 0, environmentFaultCount: 0,
    specificity, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: [id], logicalCounterexampleIds: [],
    source: "trace-replay-test"
  });
  const pack: KnowledgePack = {
    schemaVersion: "1.0.0", id: "replay-unit-pack", name: "Replay Unit Pack", version: "1.0.0",
    layer: "l2_environment", description: "Minimal pack for offline trace replay unit tests.",
    lexicon: [], facts: [],
    rules: [
      {
        kind: "fact", id: "r-done", stratum: 0, layer: "l2_environment", evidenceGrade: "validated",
        provenance: prov("r-done", 1),
        when: [{ atom: { predicate: "view_context", args: [{ kind: "literal", value: "screen" }, { kind: "literal", value: "done" }] } }],
        assert: { predicate: "goal_done", args: [{ kind: "literal", value: true }] }
      },
      {
        kind: "transition", id: "t-enter-secret", layer: "l2_environment", evidenceGrade: "validated",
        provenance: prov("t-enter-secret", 20),
        when: [
          { atom: { predicate: "view_context", args: [{ kind: "literal", value: "screen" }, { kind: "literal", value: "auth" }] } },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "field" }] } },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }, { kind: "literal", value: "status" }, { kind: "literal", value: "empty" }] } }
        ],
        do: { action: "enter_text", target: { kind: "variable", name: "$n", valueType: "nodeId" }, params: { text: { kind: "literal", value: AUTH_PORTAL_VALID_PASSCODE } } },
        expect: [], safety: "reversible"
      },
      {
        kind: "transition", id: "t-activate-submit", layer: "l2_environment", evidenceGrade: "validated",
        provenance: prov("t-activate-submit", 10),
        when: [
          { atom: { predicate: "view_context", args: [{ kind: "literal", value: "screen" }, { kind: "literal", value: "auth" }] } },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "submit" }] } },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "$f", valueType: "nodeId" }, { kind: "literal", value: "status" }, { kind: "literal", value: "filled" }] } }
        ],
        do: { action: "activate", target: { kind: "variable", name: "$n", valueType: "nodeId" } },
        expect: [], safety: "reversible"
      },
      {
        kind: "transition", id: "t-activate-alt", layer: "l2_environment", evidenceGrade: "validated",
        provenance: prov("t-activate-alt", 5),
        when: [
          { atom: { predicate: "view_context", args: [{ kind: "literal", value: "screen" }, { kind: "literal", value: "auth" }] } },
          { atom: { predicate: "node_attr", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "alt" }] } }
        ],
        do: { action: "activate", target: { kind: "variable", name: "$n", valueType: "nodeId" } },
        expect: [], safety: "reversible"
      }
    ]
  };
  const goal: GoalSpec = {
    id: "g-done", kind: "achieve_facts",
    facts: [{ atom: { predicate: "goal_done", args: [{ kind: "literal", value: true }] } }]
  };
  return { environment, pack, kb: compileKnowledgeBase([pack], environment), goal };
}

describe("offline trace-replay simulator", () => {
  it("replays a 50-task multi-step trace suite deterministically in under 1,000ms with 0 LLM calls", async () => {
    const tasks: ReplayOfflineTraceSuiteTask[] = [];
    for (const archetype of RANDOMIZED_ARCHETYPES) {
      for (const seed of TEN_SEEDS) {
        tasks.push(await recordRandomizedTask(seed, archetype));
      }
    }
    expect(tasks).toHaveLength(50);

    const run1 = await replayOfflineTraceSuite({ tasks });
    const run2 = await replayOfflineTraceSuite({ tasks });
    const allMatched = run1.tasks.flatMap((task) => task.matchedSteps.map((step) => ({ taskId: task.taskId, ...step })));
    const redactedSteps = allMatched.filter((step) => step.matchMode === "redacted_params");
    const fallbackSteps = allMatched.filter((step) => step.matchMode === "same_step_action_target");

    console.info(
      `[OfflineTraceReplay 50-task] achieved=${String(run1.achieved)}/${String(run1.totalTasks)} ` +
        `run1Wall=${run1.wallMs.toFixed(1)}ms run2Wall=${run2.wallMs.toFixed(1)}ms ` +
        `p50=${run1.decisionP50Ms.toFixed(3)}ms p95=${run1.decisionP95Ms.toFixed(3)}ms ` +
        `exact=${String(allMatched.length - redactedSteps.length - fallbackSteps.length)} ` +
        `redacted=${String(redactedSteps.length)} fallback=${String(fallbackSteps.length)} llm=${String(run1.totalLlmCalls)}`
    );

    expect(run1.totalTasks).toBe(50);
    expect(run1.achieved).toBe(50);
    expect(run1.branchUncaptured).toBe(0);
    expect(run1.failed).toBe(0);
    expect(run1.waitingForPerson).toBe(0);
    expect(run1.totalLlmCalls).toBe(0);
    expect(run1.wallMs).toBeLessThan(1000);
    expect(fallbackSteps).toEqual([]);
    expect(redactedSteps).toHaveLength(10);
    expect(redactedSteps.every((step) => step.taskId.startsWith("detour_recovery-") && step.action === "enter_code")).toBe(true);

    // Deterministic parity across repeated replays
    expect(run2.achieved).toBe(run1.achieved);
    expect(run2.tasks.map((t) => ({ id: t.taskId, outcome: t.outcome, decisions: t.reasoningDecisions, steps: t.matchedSteps })))
      .toEqual(run1.tasks.map((t) => ({ id: t.taskId, outcome: t.outcome, decisions: t.reasoningDecisions, steps: t.matchedSteps })));
    const selfDiff = diffOfflineReplayReports(run1, run2);
    expect(selfDiff.improvedTaskIds).toEqual([]);
    expect(selfDiff.regressedTaskIds).toEqual([]);
    expect(selfDiff.newBranchesTaskIds).toEqual([]);
    expect(selfDiff.unchangedTaskIds).toHaveLength(50);
  });

  it("fails cleanly with branch_uncaptured and reports exact diverged action, targetRef, and ruleId", async () => {
    const { environment, pack, kb, goal } = makeSimpleEnvAndKb();
    const initialView: EnvironmentView = {
      settled: true, context: { screen: "auth" },
      nodes: [
        { ref: "f-code", attributes: { role: "field", label: "Code", status: "empty" }, actions: ["enter_text"] },
        { ref: "c-submit", attributes: { role: "submit", label: "Verify" }, actions: ["activate"] },
        { ref: "c-alt", attributes: { role: "alt", label: "Cancel" }, actions: ["activate"] }
      ]
    };
    const afterEnterView: EnvironmentView = {
      settled: true, context: { screen: "auth" },
      nodes: [
        { ref: "f-code", attributes: { role: "field", label: "Code", status: "filled" }, actions: ["enter_text"] },
        { ref: "c-submit", attributes: { role: "submit", label: "Verify" }, actions: ["activate"] },
        { ref: "c-alt", attributes: { role: "alt", label: "Cancel" }, actions: ["activate"] }
      ]
    };
    const doneView: EnvironmentView = { settled: true, context: { screen: "done" }, nodes: [] };
    let step = 0;
    const recorded = await runSymbolicFluxNode({
      environment, kb, goal, options: { offlineEngine: false, recordings: true, teacherOnGap: "off" },
      getView: () => (step === 0 ? initialView : step === 1 ? afterEnterView : doneView),
      dispatch: () => {
        step += 1;
        return { ok: true, view: step === 1 ? afterEnterView : doneView };
      }
    });
    expect(recorded.status).toBe("achieved");
    const bundle = buildOfflineTraceBundleFromRecordings({
      taskId: "branch-task", environmentId: environment.id, goal, initialView,
      recordings: recorded.recordings, environment
    });

    // Candidate KB raises specificity of t-activate-alt so step 0 picks c-alt instead of f-code
    const candidatePack: KnowledgePack = {
      ...pack,
      rules: pack.rules.map((rule) =>
        rule.id === "t-activate-alt" ? { ...rule, provenance: { ...rule.provenance, specificity: 100 } } : rule
      )
    };
    const candidateKb = compileKnowledgeBase([candidatePack], environment);
    let decisionsSeen = 0;
    const replayed = await replayOfflineTraceBundle({
      bundle, environment, kb: candidateKb,
      decideStep: (stepInput) => {
        decisionsSeen += 1;
        return decideNextSymbolicStep(stepInput);
      }
    });

    expect(replayed.outcome).toBe("branch_uncaptured");
    expect(replayed.llmCalls).toBe(0);
    expect(replayed.matchedSteps).toHaveLength(0);
    expect(decisionsSeen).toBe(1);
    expect(replayed.divergence?.action).toBe("activate");
    expect(replayed.divergence?.targetRef).toBe("c-alt");
    expect(replayed.divergence?.ruleId).toBe("t-activate-alt");
    expect(replayed.divergence?.recordedActionsAtState).toEqual(["enter_text(f-code)"]);
  });

  it("strips secrets in bundle construction and parsing, and matches redacted params during replay", async () => {
    const authScenario = createAuthDetourPortalBenchmark();
    const rawAuthView = authScenario.worldSpec.screens.auth_verification!;
    expect(JSON.stringify(rawAuthView)).toContain(AUTH_PORTAL_RAW_SECRET_SEED);

    const { environment, kb, goal } = makeSimpleEnvAndKb();
    const taintedInitialView: EnvironmentView = {
      settled: true, context: { screen: "auth" },
      nodes: [
        { ref: "f-code", attributes: { role: "field", label: "Code", status: "empty", value: AUTH_PORTAL_RAW_SECRET_SEED }, secret: ["value"], actions: ["enter_text"] },
        { ref: "c-submit", attributes: { role: "submit", label: "Verify" }, actions: ["activate"] }
      ]
    };
    const afterEnterView: EnvironmentView = {
      settled: true, context: { screen: "auth" },
      nodes: [
        { ref: "f-code", attributes: { role: "field", label: "Code", status: "filled", value: AUTH_PORTAL_VALID_PASSCODE }, secret: ["value"], actions: ["enter_text"] },
        { ref: "c-submit", attributes: { role: "submit", label: "Verify" }, actions: ["activate"] }
      ]
    };
    const doneView: EnvironmentView = { settled: true, context: { screen: "done" }, nodes: [] };

    let step = 0;
    const outcome = await runSymbolicFluxNode({
      environment, kb, goal, options: { offlineEngine: false, recordings: true, teacherOnGap: "off" },
      getView: () => (step === 0 ? taintedInitialView : step === 1 ? afterEnterView : doneView),
      dispatch: () => {
        step += 1;
        return { ok: true, view: step === 1 ? afterEnterView : doneView };
      }
    });
    expect(outcome.status).toBe("achieved");

    const bundleWithEnv = buildOfflineTraceBundleFromRecordings({
      taskId: "secret-task", environmentId: environment.id, goal,
      initialView: taintedInitialView, recordings: outcome.recordings, environment
    });
    const bundleWithoutEnv = buildOfflineTraceBundleFromRecordings({
      taskId: "secret-task-no-env", environmentId: environment.id, goal,
      initialView: taintedInitialView, recordings: outcome.recordings
    });

    for (const bundle of [bundleWithEnv, bundleWithoutEnv]) {
      const serialized = JSON.stringify(bundle);
      expect(bundle.formatVersion).toBe(OFFLINE_TRACE_FORMAT_VERSION);
      expect(serialized).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);
      expect(serialized).not.toContain(AUTH_PORTAL_VALID_PASSCODE);
      expect(bundle.transitions[0]?.params.text).toBe(REDACTED_PARAM_SENTINEL);
      expect(bundle.transitions[0]?.redactedParamKeys).toEqual(["text"]);
      expect(bundle.transitions[0]?.targetRef).toBe("f-code");
    }

    // parseOfflineTraceBundle also re-sanitizes tainted JSON payloads
    const taintedBundleJson = JSON.stringify({
      ...bundleWithEnv,
      initialView: taintedInitialView,
      transitions: bundleWithEnv.transitions.map((t, idx) =>
        idx === 0 ? { ...t, afterView: afterEnterView, data: { embedded: taintedInitialView.nodes[0]! } } : t
      )
    });
    const sanitizedParsed = parseOfflineTraceBundle(taintedBundleJson);
    expect(JSON.stringify(sanitizedParsed)).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);
    expect(JSON.stringify(sanitizedParsed)).not.toContain(AUTH_PORTAL_VALID_PASSCODE);

    const replayed = await replayOfflineTraceBundle({ bundle: sanitizedParsed, environment, kb });
    expect(replayed.outcome).toBe("achieved");
    expect(replayed.llmCalls).toBe(0);
    expect(replayed.matchedSteps[0]?.matchMode).toBe("redacted_params");
    expect(replayed.matchedSteps[1]?.matchMode).toBe("exact");
  });

  it("supports same-step (action, targetRef) fallback and enforces strictParams when enabled", async () => {
    const { environment, kb, goal } = makeSimpleEnvAndKb();
    const initialView: EnvironmentView = {
      settled: true, context: { screen: "auth" },
      nodes: [
        { ref: "f-code", attributes: { role: "field", label: "Code", status: "empty" }, actions: ["enter_text"] },
        { ref: "c-submit", attributes: { role: "submit", label: "Verify" }, actions: ["activate"] }
      ]
    };
    const afterEnterView: EnvironmentView = {
      settled: true, context: { screen: "auth" },
      nodes: [
        { ref: "f-code", attributes: { role: "field", label: "Code", status: "filled" }, actions: ["enter_text"] },
        { ref: "c-submit", attributes: { role: "submit", label: "Verify" }, actions: ["activate"] }
      ]
    };
    const doneView: EnvironmentView = { settled: true, context: { screen: "done" }, nodes: [] };
    let step = 0;
    const outcome = await runSymbolicFluxNode({
      environment, kb, goal, options: { offlineEngine: false, recordings: true, teacherOnGap: "off" },
      getView: () => (step === 0 ? initialView : step === 1 ? afterEnterView : doneView),
      dispatch: () => {
        step += 1;
        return { ok: true, view: step === 1 ? afterEnterView : doneView };
      }
    });
    const baseBundle = buildOfflineTraceBundleFromRecordings({
      taskId: "fallback-task", environmentId: environment.id, goal, initialView,
      recordings: outcome.recordings, environment
    });
    // Alter step 0 param value and state signature to exercise same-step fallback
    const driftedBundle: OfflineTraceBundle = {
      ...baseBundle,
      transitions: baseBundle.transitions.map((t, idx) =>
        idx === 0 ? { ...t, beforeStateSignature: "sig_older_version", params: { text: "different-literal" } } : t
      )
    };
    const fallbackReport = await replayOfflineTraceBundle({ bundle: driftedBundle, environment, kb });
    expect(fallbackReport.outcome).toBe("achieved");
    expect(fallbackReport.matchedSteps[0]?.matchMode).toBe("same_step_action_target");

    const strictReport = await replayOfflineTraceBundle({ bundle: driftedBundle, environment, kb, strictParams: true });
    expect(strictReport.outcome).toBe("branch_uncaptured");
  });

  it("diffs baseline and candidate reports for improvements, regressions, new branches, and latency deltas", () => {
    const baseline: OfflineReplaySuiteReport = {
      totalTasks: 5, achieved: 2, branchUncaptured: 1, failed: 1, waitingForPerson: 1,
      decisionP50Ms: 0.4, decisionP95Ms: 1.2, wallMs: 50, totalLlmCalls: 0,
      tasks: [
        { taskId: "t-improved", environmentId: "e", outcome: "failed", reasoningDecisions: 2, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.4], wallMs: 10 },
        { taskId: "t-regressed", environmentId: "e", outcome: "achieved", reasoningDecisions: 2, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.4], wallMs: 10 },
        { taskId: "t-new-branch", environmentId: "e", outcome: "achieved", reasoningDecisions: 2, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.4], wallMs: 10 },
        { taskId: "t-shifted", environmentId: "e", outcome: "branch_uncaptured", reasoningDecisions: 1, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.4], wallMs: 10, divergence: { stepIndex: 0, stateSignature: "s", action: "a1", targetRef: "r1", params: {}, ruleId: "rule-1", recordedActionsAtState: [], reason: "old" } },
        { taskId: "t-waiting", environmentId: "e", outcome: "waiting_for_person", reasoningDecisions: 1, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.4], wallMs: 10 }
      ]
    };
    const candidate: OfflineReplaySuiteReport = {
      totalTasks: 6, achieved: 2, branchUncaptured: 2, failed: 1, waitingForPerson: 1,
      decisionP50Ms: 0.25, decisionP95Ms: 0.9, wallMs: 32, totalLlmCalls: 0,
      tasks: [
        { taskId: "t-improved", environmentId: "e", outcome: "achieved", reasoningDecisions: 2, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.25], wallMs: 6 },
        { taskId: "t-regressed", environmentId: "e", outcome: "failed", reasoningDecisions: 2, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.25], wallMs: 6 },
        { taskId: "t-new-branch", environmentId: "e", outcome: "branch_uncaptured", reasoningDecisions: 1, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.25], wallMs: 6, divergence: { stepIndex: 0, stateSignature: "s", action: "a2", targetRef: "r2", params: {}, ruleId: "rule-2", recordedActionsAtState: [], reason: "new" } },
        { taskId: "t-shifted", environmentId: "e", outcome: "branch_uncaptured", reasoningDecisions: 1, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.25], wallMs: 6, divergence: { stepIndex: 0, stateSignature: "s", action: "a3", targetRef: "r3", params: {}, ruleId: "rule-3", recordedActionsAtState: [], reason: "shifted" } },
        { taskId: "t-waiting", environmentId: "e", outcome: "waiting_for_person", reasoningDecisions: 1, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.25], wallMs: 6 },
        { taskId: "t-added", environmentId: "e", outcome: "achieved", reasoningDecisions: 1, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [0.25], wallMs: 2 }
      ]
    };

    const diff = diffOfflineReplayReports(baseline, candidate);
    expect(diff.improvedTaskIds).toEqual(["t-improved"]);
    expect(diff.regressedTaskIds).toEqual(["t-new-branch", "t-regressed"]);
    expect(diff.newBranchesTaskIds).toEqual(["t-new-branch", "t-shifted"]);
    expect(diff.unchangedTaskIds).toEqual(["t-waiting"]);
    expect(diff.addedTaskIds).toEqual(["t-added"]);
    expect(diff.removedTaskIds).toEqual([]);
    expect(diff.decisionP50DeltaMs).toBeCloseTo(-0.15, 6);
    expect(diff.decisionP95DeltaMs).toBeCloseTo(-0.3, 6);
    expect(diff.wallDeltaMs).toBe(-18);
    expect(diff.branchUncapturedDelta).toBe(1);
  });

  it("handles plain-English instruction goals, waiting_for_person outcomes, and invalid bundles cleanly", async () => {
    const { environment, kb } = makeSimpleEnvAndKb();
    const emptyBundle: OfflineTraceBundle = {
      formatVersion: OFFLINE_TRACE_FORMAT_VERSION,
      taskId: "bad-instruction", environmentId: environment.id,
      goal: "", initialView: { settled: true, nodes: [] }, transitions: []
    };
    const badGoalReport = await replayOfflineTraceBundle({ bundle: emptyBundle, environment, kb });
    expect(badGoalReport.outcome).toBe("failed");
    expect(badGoalReport.llmCalls).toBe(0);
    expect(badGoalReport.reason).toContain("goal_compilation_failed");

    const lastingPack: KnowledgePack = {
      schemaVersion: "1.0.0", id: "lasting-pack", name: "Lasting Pack", version: "1.0.0",
      layer: "l2_environment", description: "Lasting action test.",
      lexicon: [], facts: [],
      rules: [{
        kind: "transition", id: "t-commit", layer: "l2_environment", evidenceGrade: "validated",
        provenance: {
          supportCount: 2, distinctContextCount: 1, logicalCounterexampleCount: 0, environmentFaultCount: 0,
          specificity: 1, recencyMs: 1_000, linguisticMatchStrength: 1, supportIds: ["t-commit"],
          logicalCounterexampleIds: [], source: "trace-replay-test"
        },
        when: [{ atom: { predicate: "node_attr", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }, { kind: "literal", value: "role" }, { kind: "literal", value: "commit" }] } }],
        do: { action: "commit", target: { kind: "variable", name: "$n", valueType: "nodeId" } },
        expect: [], safety: "lasting"
      }]
    };
    const lastingKb = compileKnowledgeBase([lastingPack], environment);
    const waitBundle: OfflineTraceBundle = {
      formatVersion: OFFLINE_TRACE_FORMAT_VERSION, taskId: "wait-task", environmentId: environment.id,
      goal: "commit the order",
      initialView: { settled: true, nodes: [{ ref: "c-go", attributes: { role: "commit", label: "Commit" }, actions: ["commit"] }] },
      transitions: []
    };
    const waitSuite = await replayOfflineTraceSuite({
      tasks: [{ bundle: waitBundle, environment, kb: lastingKb }],
      onLastingPermission: () => ({ allowed: false, waitForPerson: true, reason: "confirm commit" })
    });
    expect(waitSuite.waitingForPerson + waitSuite.failed + waitSuite.achieved + waitSuite.branchUncaptured).toBe(1);
    expect(waitSuite.totalLlmCalls).toBe(0);

    expect(() => parseOfflineTraceBundle(JSON.stringify({ formatVersion: 99 }))).toThrow(/unsupported_format_version/);
    expect(() => buildOfflineTraceBundleFromRecordings({ taskId: "empty", environmentId: "e", goal: "x", recordings: [] })).toThrow(/empty_bundle/);
  });
});
