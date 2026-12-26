import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectionRule, GoalSpec, RuleProvenance } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentNode,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import { createFxkmBuilder } from "@fluxiq/fxkm";
import {
  encodeRuleForFxkm,
  openLayeredModelDatabase
} from "../../../../../persistence/automation/connections/model-db/index.ts";
import {
  groundAttributeText,
  ingestEnvironmentView,
  runStratifiedInference
} from "../../../../../../runtime/connections/index.ts";
import { createFluxNodeSymbolicHost } from "../default-host.ts";
import type { FluxNodeSymbolicRuntimeRequest } from "../symbolic-run.ts";

vi.mock("../../../../../../runtime/connections/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../../../runtime/connections/index.ts")>();
  return {
    ...actual,
    groundAttributeText: vi.fn((input: Parameters<typeof actual.groundAttributeText>[0]) =>
      actual.groundAttributeText(input)
    )
  };
});

const TEST_PROVENANCE: RuleProvenance = {
  supportCount: 1,
  distinctContextCount: 1,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 1,
  recencyMs: 0,
  linguisticMatchStrength: 1,
  supportIds: ["test"],
  logicalCounterexampleIds: []
};

const TEST_ENV = defineEnvironment({
  id: "host-step-cache-test-env",
  title: "Host Step Cache Test Environment",
  runtime: "neutral",
  attributes: {
    label: { weight: 4 }
  },
  identity: {
    idFrom: ["label"]
  },
  actions: {
    activate: {
      description: "Activate a control.",
      params: z.object({ target: environmentNodeId() })
    }
  },
  guidance: {
    instructions: "Operate controls in the test environment."
  }
});

const cleanups: (() => Promise<void>)[] = [];

const SELECT_BY_QUERY_RULE: ConnectionRule = {
  kind: "transition",
  id: "l1.trans.select-by-query",
  name: "Activate node matching targetQuery binding",
  layer: "l1_global",
  evidenceGrade: "validated",
  provenance: TEST_PROVENANCE,
  when: [
    {
      atom: {
        predicate: "input_binding",
        args: [
          { kind: "literal", value: "targetQuery" },
          { kind: "variable", name: "q", valueType: "string" }
        ]
      },
      expectedTruth: "true"
    },
    {
      atom: {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: "ctrl", valueType: "nodeId" },
          { kind: "literal", value: "label" },
          { kind: "variable", name: "q", valueType: "string" }
        ]
      },
      expectedTruth: "true"
    },
    {
      atom: {
        predicate: "offers_action",
        args: [
          { kind: "variable", name: "ctrl", valueType: "nodeId" },
          { kind: "literal", value: "activate" }
        ]
      },
      expectedTruth: "true"
    }
  ],
  do: { action: "activate", target: { kind: "variable", name: "ctrl", valueType: "nodeId" } },
  expect: [],
  safety: "read_only",
  enabled: true
};

async function openSelectByQueryDb(prefix: string) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  const l1Path = path.join(dir, "l1.fxkm");
  const builder = createFxkmBuilder({ layer: "l1_global" });
  builder.pushRule(encodeRuleForFxkm(SELECT_BY_QUERY_RULE));
  builder.finish(l1Path);
  const modelDb = await openLayeredModelDatabase({ globalPath: l1Path });
  cleanups.push(async () => {
    await modelDb.close();
    await rm(dir, { recursive: true, force: true });
  });
  return modelDb;
}

function makeAchieveDoneStep(id: string, targetQuery: string) {
  return {
    id,
    kind: "achieve_facts" as const,
    inputBindings: { targetQuery },
    facts: [
      {
        atom: {
          predicate: "node_attr",
          args: [
            { kind: "variable" as const, name: "n", valueType: "nodeId" as const },
            { kind: "literal" as const, value: "label" },
            { kind: "literal" as const, value: "Done" }
          ]
        }
      }
    ]
  };
}

function createTestRequest(slug: string, name: string, goalText: string): FluxNodeSymbolicRuntimeRequest {
  const parsedSpec = parseFluxNodeSpec({
    name,
    start: "about:blank",
    runtime: "neutral",
    scope: { acts: [] },
    goal: goalText
  });
  if (!parsedSpec.ok) {
    throw new Error(`Invalid test spec: ${parsedSpec.issues.map((i) => i.message).join("; ")}`);
  }
  const spec = parsedSpec.value;
  return {
    registered: {
      name: spec.name,
      flowId: `flow.${slug}`,
      projectId: `proj.${slug}`,
      specHash: `hash-${slug}`,
      flowPath: `flows/${slug}.json`,
      spec,
      registeredAt: 0
    },
    spec,
    runId: `run.${slug}`,
    flowId: `flow.${slug}`,
    projectId: `proj.${slug}`,
    actScope: `scope.${slug}`,
    goalText: spec.goal,
    inputs: {},
    options: {
      mode: "explore",
      reasoner: "symbolic",
      offlineEngine: false,
      recordings: false,
      teacherOnGap: "off",
      retries: 0,
      judge: "off",
      budgetUsd: 0,
      prediction: "off"
    },
    repeatPolicy: { mode: "strict" },
    permittedConsequences: [],
    permittedActs: []
  };
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

describe("default-host fallback step cache reuse", () => {
  it("reuses groundedWm and fallbackInf on same-view decideStep calls, handles binding/data updates, and clears on gap resolution", async () => {
    const modelDb = await openSelectByQueryDb("fxkm-host-step-cache-");

    let attrAccessCount = 0;
    const trackedAttributes = new Proxy(TEST_ENV.attributes, {
      get(target, prop, receiver) {
        if (prop === "label") attrAccessCount += 1;
        return Reflect.get(target, prop, receiver);
      }
    });
    const trackedEnv = { ...TEST_ENV, attributes: trackedAttributes };

    const viewA: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "ref-alpha", attributes: { label: "Alpha" }, actions: ["activate"] },
        { ref: "ref-beta", attributes: { label: "Beta" }, actions: ["activate"] }
      ]
    };
    const goal: GoalSpec = {
      id: "seq-cached-step",
      kind: "sequence",
      latchCompleted: true,
      steps: [makeAchieveDoneStep("step-alpha", "Alpha"), makeAchieveDoneStep("step-beta", "Beta")]
    };

    const host = createFluxNodeSymbolicHost({
      modelDb,
      onEngineLog: () => {},
      resolveEnvironment: () => ({
        environment: trackedEnv,
        goal,
        getView: () => viewA,
        dispatch: () => ({ ok: true, view: viewA, data: { count: 1 } }),
        onGapResolution: () => {}
      })
    });
    cleanups.push(() => host.close());

    const request = createTestRequest("cache-test", "test.step-cache-host", "Complete step alpha then step beta");

    const binding = await host.prepare(request);
    cleanups.push(async () => {
      await binding.close?.();
    });

    await binding.getView();
    const wm0 = ingestEnvironmentView({ environment: TEST_ENV, view: viewA, viewSequence: 0, observedAtMs: 0 });
    const wm1 = ingestEnvironmentView({ environment: TEST_ENV, view: viewA, viewSequence: 1, observedAtMs: 1000 });
    const wm2 = ingestEnvironmentView({ environment: TEST_ENV, view: viewA, viewSequence: 2, observedAtMs: 2000 });
    const emptyInf = runStratifiedInference({ kb: binding.kb, workingMemory: wm0 });

    // Call 1: cold miss -> ingests groundedWm & computes fallbackInf.
    attrAccessCount = 0;
    const dec1 = binding.decideStep!({
      kb: binding.kb,
      workingMemory: wm0,
      inferenceState: emptyInf,
      goal,
      environment: trackedEnv
    });
    expect(dec1.status).toBe("act");
    expect(wm0.nodes.get(dec1.action!.targetNodeId!)?.attributes.label).toBe("Alpha");
    expect(attrAccessCount).toBeGreaterThan(0);

    // Call 2: unchanged view + unchanged bindings -> reuses cached groundedWm & fallbackInf (0 re-ingest).
    attrAccessCount = 0;
    const dec2 = binding.decideStep!({
      kb: binding.kb,
      workingMemory: wm1,
      inferenceState: emptyInf,
      goal,
      environment: trackedEnv
    });
    expect(dec2.status).toBe("act");
    expect(dec2.action?.targetNodeId).toBe(dec1.action?.targetNodeId);
    expect(attrAccessCount).toBe(0);

    // Call 3: unchanged view + new dataReturned + changed activeBindings (step 0 latched -> step 1 Beta)
    // -> still reuses cached groundedWm (0 re-ingest) while recomputing fallbackInf for Beta!
    await binding.dispatch({ action: "activate", params: { target: "ref-alpha" }, safety: "read_only" });
    attrAccessCount = 0;
    const dec3 = binding.decideStep!({
      kb: binding.kb,
      workingMemory: wm2,
      inferenceState: emptyInf,
      goal,
      trackingState: { latchedStepIndices: new Set([0]) },
      runState: { latchedStepIndices: new Set([0]) },
      environment: trackedEnv
    });
    expect(dec3.status).toBe("act");
    expect(wm2.nodes.get(dec3.action!.targetNodeId!)?.attributes.label).toBe("Beta");
    expect(attrAccessCount).toBe(0);

    // Call 4: onGapResolution triggers clearFallbackKbCache -> clears step cache so next decideStep re-ingests.
    await binding.onGapResolution!({
      status: "waiting_for_person",
      teacherAttempted: false,
      gap: {
        id: "g1",
        kind: "unknown_action_effect",
        stepIndex: 2,
        snapshotId: "snap_2",
        detectedAtMs: 2000,
        summary: "Clarify",
        proofTreeId: "p1"
      },
      question: {
        gapId: "g1",
        gapKind: "unknown_action_effect",
        stepIndex: 2,
        summary: "Clarify",
        explanation: "Need guidance",
        prompt: "Clarify",
        options: [],
        reasonForPause: "test"
      }
    });
    attrAccessCount = 0;
    const dec4 = binding.decideStep!({
      kb: binding.kb,
      workingMemory: wm2,
      inferenceState: emptyInf,
      goal,
      trackingState: { latchedStepIndices: new Set([0]) },
      runState: { latchedStepIndices: new Set([0]) },
      environment: trackedEnv
    });
    expect(dec4.status).toBe("act");
    expect(wm2.nodes.get(dec4.action!.targetNodeId!)?.attributes.label).toBe("Beta");
    expect(attrAccessCount).toBeGreaterThan(0);
  });

  it("reuses groundedWm across viewA -> viewB -> viewA toggles with 0 re-ingest and evicts LRU entries beyond 8 views", async () => {
    const modelDb = await openSelectByQueryDb("fxkm-host-step-lru-");

    let attrAccessCount = 0;
    const trackedAttributes = new Proxy(TEST_ENV.attributes, {
      get(target, prop, receiver) {
        if (prop === "label") attrAccessCount += 1;
        return Reflect.get(target, prop, receiver);
      }
    });
    const trackedEnv = { ...TEST_ENV, attributes: trackedAttributes };

    const makeView = (id: string, targetLabel: string): EnvironmentView => ({
      settled: true,
      context: { location: `app://page/${id}` },
      nodes: [
        { ref: `ref-${id}-target`, attributes: { label: targetLabel }, actions: ["activate"] },
        { ref: `ref-${id}-other`, attributes: { label: `Other ${id}` }, actions: ["activate"] }
      ]
    });
    const viewA = makeView("list", "Alpha");
    const viewB = makeView("detail", "Alpha");
    let currentView: EnvironmentView = viewA;

    const goal: GoalSpec = {
      id: "seq-lru-toggle",
      kind: "sequence",
      latchCompleted: true,
      steps: [makeAchieveDoneStep("step-alpha", "Alpha")]
    };

    const host = createFluxNodeSymbolicHost({
      modelDb,
      onEngineLog: () => {},
      resolveEnvironment: () => ({
        environment: trackedEnv,
        goal,
        getView: () => currentView,
        dispatch: () => ({ ok: true, view: currentView })
      })
    });
    cleanups.push(() => host.close());

    const request = createTestRequest("lru-test", "test.step-lru-host", "Toggle between views with LRU cache reuse");

    const binding = await host.prepare(request);
    cleanups.push(async () => {
      await binding.close?.();
    });

    const decideOnView = async (view: EnvironmentView, stepIndex: number) => {
      currentView = view;
      await binding.getView();
      const wm = ingestEnvironmentView({
        environment: TEST_ENV,
        view,
        viewSequence: stepIndex,
        observedAtMs: stepIndex * 1_000
      });
      const emptyInf = runStratifiedInference({ kb: binding.kb, workingMemory: wm });
      attrAccessCount = 0;
      const decision = binding.decideStep!({
        kb: binding.kb,
        workingMemory: wm,
        inferenceState: emptyInf,
        goal,
        environment: trackedEnv
      });
      return { decision, wm, accesses: attrAccessCount };
    };

    // Visit viewA (cold miss -> ingests).
    const rA0 = await decideOnView(viewA, 0);
    expect(rA0.decision.status).toBe("act");
    expect(rA0.wm.nodes.get(rA0.decision.action!.targetNodeId!)?.attributes.label).toBe("Alpha");
    expect(rA0.accesses).toBeGreaterThan(0);

    // Visit viewB (cold miss -> ingests).
    const rB1 = await decideOnView(viewB, 1);
    expect(rB1.decision.status).toBe("act");
    expect(rB1.accesses).toBeGreaterThan(0);

    // Return to viewA via back() -> LRU cache HIT (0 re-ingest!).
    const rA2 = await decideOnView(viewA, 2);
    expect(rA2.decision.status).toBe("act");
    expect(rA2.decision.action?.targetNodeId).toBe(rA0.decision.action?.targetNodeId);
    expect(rA2.accesses).toBe(0);

    // Return to viewB -> LRU cache HIT (0 re-ingest!).
    const rB3 = await decideOnView(viewB, 3);
    expect(rB3.decision.status).toBe("act");
    expect(rB3.decision.action?.targetNodeId).toBe(rB1.decision.action?.targetNodeId);
    expect(rB3.accesses).toBe(0);

    // Visit 7 more distinct views (total 9 distinct views: viewA, viewB, extra0..extra6).
    // Because viewA was touched at step 2 and viewB at step 3, viewA is the oldest and gets evicted on extra6!
    const extraViews = Array.from({ length: 7 }, (_, i) => makeView(`extra-${i}`, "Alpha"));
    for (let i = 0; i < extraViews.length; i += 1) {
      const rExtra = await decideOnView(extraViews[i]!, 4 + i);
      expect(rExtra.decision.status).toBe("act");
      expect(rExtra.accesses).toBeGreaterThan(0);
    }

    // viewB is still inside the 8-slot LRU window -> 0 re-ingest!
    const rBHit = await decideOnView(viewB, 20);
    expect(rBHit.decision.status).toBe("act");
    expect(rBHit.accesses).toBe(0);

    // viewA was evicted when the 9th view entered -> re-ingests cleanly!
    const rAMiss = await decideOnView(viewA, 21);
    expect(rAMiss.decision.status).toBe("act");
    expect(rAMiss.accesses).toBeGreaterThan(0);
  });

  it("reuses cross-step groundingCache across viewA -> viewB -> viewA_drifted so only changed strings re-run groundAttributeText", async () => {
    const modelDb = await openSelectByQueryDb("fxkm-host-grounding-cache-");

    const sharedNavNodes: EnvironmentNode[] = Array.from({ length: 80 }, (_, i) => ({
      ref: `nav-${i}`,
      attributes: { label: `Sidebar Reference Item ${i}` },
      actions: ["activate"]
    }));
    const listOnlyNodes: EnvironmentNode[] = Array.from({ length: 40 }, (_, i) => ({
      ref: `method-${i}`,
      attributes: { label: i === 0 ? "Alpha" : `Array.prototype.method${i}()` },
      actions: ["activate"]
    }));
    const makeBannerNodes = (version: string): EnvironmentNode[] =>
      Array.from({ length: 12 }, (_, i) => ({
        ref: `banner-${i}`,
        attributes: { label: `Ad slot ${version} unit ${i}` }
      }));
    const detailOnlyNodes: EnvironmentNode[] = Array.from({ length: 25 }, (_, i) => ({
      ref: `detail-${i}`,
      attributes: { label: i === 0 ? "Alpha" : `Detail paragraph ${i} for method at()` },
      actions: ["activate"]
    }));

    const viewA: EnvironmentView = {
      settled: true,
      context: { location: "app://mdn/Array" },
      nodes: [...sharedNavNodes, ...listOnlyNodes, ...makeBannerNodes("v1")]
    };
    const viewB: EnvironmentView = {
      settled: true,
      context: { location: "app://mdn/Array/at" },
      nodes: [...sharedNavNodes, ...detailOnlyNodes]
    };
    const viewADrifted: EnvironmentView = {
      settled: true,
      context: { location: "app://mdn/Array" },
      nodes: [...sharedNavNodes, ...listOnlyNodes, ...makeBannerNodes("v2")]
    };

    let currentView: EnvironmentView = viewA;
    const goal: GoalSpec = {
      id: "seq-drifted-return",
      kind: "sequence",
      latchCompleted: true,
      steps: [makeAchieveDoneStep("step-alpha", "Alpha")]
    };

    const host = createFluxNodeSymbolicHost({
      modelDb,
      onEngineLog: () => {},
      resolveEnvironment: () => ({
        environment: TEST_ENV,
        goal,
        getView: () => currentView,
        dispatch: () => ({ ok: true, view: currentView }),
        onGapResolution: () => {}
      })
    });
    cleanups.push(() => host.close());

    const request = createTestRequest("drifted-test", "test.drifted-grounding-host", "Reuse grounding across drifted back transitions");

    const binding = await host.prepare(request);
    cleanups.push(async () => {
      await binding.close?.();
    });

    const groundSpy = vi.mocked(groundAttributeText);
    const decideOnView = async (view: EnvironmentView, stepIndex: number) => {
      currentView = view;
      await binding.getView();
      const wm = ingestEnvironmentView({
        environment: TEST_ENV,
        view,
        viewSequence: stepIndex,
        observedAtMs: stepIndex * 1_000
      });
      const emptyInf = runStratifiedInference({ kb: binding.kb, workingMemory: wm });
      groundSpy.mockClear();
      const decision = binding.decideStep!({
        kb: binding.kb,
        workingMemory: wm,
        inferenceState: emptyInf,
        goal,
        environment: TEST_ENV
      });
      return { decision, wm, groundCalls: groundSpy.mock.calls.length };
    };

    // Step 0: cold viewA grounds all 132 distinct labels.
    const rA0 = await decideOnView(viewA, 0);
    expect(rA0.decision.status).toBe("act");
    expect(rA0.wm.nodes.get(rA0.decision.action!.targetNodeId!)?.attributes.label).toBe("Alpha");
    expect(rA0.groundCalls).toBe(132);

    // Step 1: detail viewB shares 80 sidebar items + "Alpha" -> only 24 new detail strings ground!
    const rB1 = await decideOnView(viewB, 1);
    expect(rB1.decision.status).toBe("act");
    expect(rB1.groundCalls).toBe(24);

    // Step 2: back() to drifted viewA (stateSignature differs so fallbackStepCache misses,
    // but 120 of 132 nodes are unchanged) -> ONLY the 12 changed banner strings ground!
    const rADrifted = await decideOnView(viewADrifted, 2);
    expect(rADrifted.decision.status).toBe("act");
    expect(rADrifted.wm.stateSignature).not.toBe(rA0.wm.stateSignature);
    expect(rADrifted.wm.nodes.get(rADrifted.decision.action!.targetNodeId!)?.attributes.label).toBe("Alpha");
    expect(rADrifted.groundCalls).toBe(12);

    // Gap resolution clears grounding caches so next drifted view re-grounds all 132 strings.
    await binding.onGapResolution!({
      status: "waiting_for_person",
      teacherAttempted: false,
      gap: {
        id: "g2",
        kind: "unknown_action_effect",
        stepIndex: 2,
        snapshotId: "snap_2",
        detectedAtMs: 2000,
        summary: "Clarify",
        proofTreeId: "p2"
      },
      question: {
        gapId: "g2",
        gapKind: "unknown_action_effect",
        stepIndex: 2,
        summary: "Clarify",
        explanation: "Need guidance",
        prompt: "Clarify",
        options: [],
        reasonForPause: "test"
      }
    });
    const viewADriftedV3: EnvironmentView = {
      settled: true,
      context: { location: "app://mdn/Array" },
      nodes: [...sharedNavNodes, ...listOnlyNodes, ...makeBannerNodes("v3")]
    };
    const rAfterClear = await decideOnView(viewADriftedV3, 3);
    expect(rAfterClear.decision.status).toBe("act");
    expect(rAfterClear.groundCalls).toBe(132);
  });
});
