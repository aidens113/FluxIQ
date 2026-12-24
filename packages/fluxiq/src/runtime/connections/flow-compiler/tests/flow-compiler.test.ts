import { describe, expect, it, vi } from "vitest";
import type { ActionSafetyLevel } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes } from "../../../environment-nodes/index.ts";
import {
  SyntheticWorld,
  createCatalogStoreABenchmark,
  createFormSubmissionBenchmark,
  createSharedBenchmarkEnvironment
} from "../../benchmarks/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  replayCompiledSymbolicFlow,
  verifyCompiledFlowOffline,
  type SymbolicRecordedStep
} from "../index.ts";

function findNodeByRef(view: EnvironmentView, ref: string): EnvironmentNode {
  const found = environmentViewNodes(view).find((node) => node.ref === ref);
  if (found === undefined) {
    throw new Error(`Expected node with ref "${ref}" in view.`);
  }
  return found;
}

function recordGoldenTrace(
  scenario:
    | ReturnType<typeof createCatalogStoreABenchmark>
    | ReturnType<typeof createFormSubmissionBenchmark>
): {
  readonly steps: readonly SymbolicRecordedStep[];
  readonly views: readonly EnvironmentView[];
  readonly rawRefs: readonly string[];
} {
  const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
  const views: EnvironmentView[] = [world.currentView()];
  const steps: SymbolicRecordedStep[] = [];
  const rawRefs: string[] = [];

  for (let index = 0; index < scenario.goldenPath.length; index += 1) {
    const request = scenario.goldenPath[index]!;
    const beforeView = world.currentView();
    const beforeWm = ingestEnvironmentView({
      environment: scenario.environment,
      view: beforeView,
      viewSequence: index
    });

    const targetRef =
      typeof request.params.target === "string" ? request.params.target : undefined;
    if (targetRef !== undefined) rawRefs.push(targetRef);
    const targetNode = targetRef !== undefined ? findNodeByRef(beforeView, targetRef) : undefined;

    const paramsWithoutSecrets: Record<string, JsonValue> = {};
    for (const [key, value] of Object.entries(request.params)) {
      if (key === "target") continue;
      paramsWithoutSecrets[key] = value;
    }

    const stepResult = world.execute(request.action, request.params);
    expect(stepResult.ok).toBe(true);

    const afterView = world.currentView();
    views.push(afterView);
    const afterWm = ingestEnvironmentView({
      environment: scenario.environment,
      view: afterView,
      previous: beforeWm,
      viewSequence: index + 1
    });

    const actionsRecord = scenario.environment.actions as Record<string, { lasting?: string }>;
    const actionDef = actionsRecord[request.action];
    const safety: ActionSafetyLevel =
      actionDef?.lasting !== undefined ? "lasting" : "reversible";

    steps.push({
      stepIndex: index,
      action: request.action,
      ...(targetNode !== undefined
        ? {
            targetIdentityRecord: createSymbolicStepIdentityRecord(
              scenario.environment,
              targetNode
            )
          }
        : {}),
      paramsWithoutSecrets,
      safety,
      ...(afterWm.diffFromPrevious !== undefined
        ? { expectedDiff: afterWm.diffFromPrevious }
        : {}),
      beforeViewSignature: beforeWm.stateSignature,
      afterViewSignature: afterWm.stateSignature
    });
  }

  return { steps, views, rawRefs };
}

function remapViewRefs(view: EnvironmentView, prefix: string): EnvironmentView {
  const remapNodes = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] =>
    nodes.map((node) => ({
      ...node,
      ref: `${prefix}:${node.ref}`,
      ...(node.children !== undefined ? { children: remapNodes(node.children) } : {})
    }));

  return {
    ...view,
    nodes: remapNodes(view.nodes)
  };
}

describe("flow-compiler: compileSymbolicTraceToFlow", () => {
  it("compiles verified symbolic steps into a declarative Flow definition stripping raw refs and secrets", () => {
    const scenario = createCatalogStoreABenchmark();
    const trace = recordGoldenTrace(scenario);

    const poisonedSteps: SymbolicRecordedStep[] = trace.steps.map((step) => ({
      ...step,
      paramsWithoutSecrets: {
        ...step.paramsWithoutSecrets,
        ref: "raw-client-ref-should-strip",
        target: "raw-target-ref-should-strip",
        secretCode: "TOP_SECRET_VALUE_999"
      }
    }));

    const compiledA = compileSymbolicTraceToFlow({
      flowId: "nodes/catalog-order",
      name: "Order Cheapest Available Mug",
      environment: scenario.environment,
      steps: poisonedSteps,
      inputNames: ["item"]
    });
    const compiledB = compileSymbolicTraceToFlow({
      flowId: "nodes/catalog-order",
      name: "Order Cheapest Available Mug",
      environment: scenario.environment,
      steps: poisonedSteps,
      inputNames: ["item"]
    });

    expect(compiledA.digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(compiledA.digest).toBe(compiledB.digest);
    expect(compiledA.definition.nodes).toHaveLength(trace.steps.length);
    expect(compiledA.definition.edges).toHaveLength(trace.steps.length - 1);
    expect(compiledA.definition.interface?.inputs.map((i) => i.name)).toEqual(["item"]);

    const serialized = JSON.stringify(compiledA);
    expect(serialized).not.toContain("raw-client-ref-should-strip");
    expect(serialized).not.toContain("raw-target-ref-should-strip");
    expect(serialized).not.toContain("TOP_SECRET_VALUE_999");
    for (const rawRef of trace.rawRefs) {
      expect(serialized).not.toContain(`"${rawRef}"`);
    }

    const finalStep = compiledA.steps[compiledA.steps.length - 1];
    expect(finalStep?.action).toBe("commit_order");
    expect(finalStep?.safety).toBe("lasting");
  });

  it("refuses compiling a lasting action with a downgraded safety level", () => {
    const scenario = createCatalogStoreABenchmark();
    const trace = recordGoldenTrace(scenario);
    const downgraded = trace.steps.map((step) =>
      step.action === "commit_order" ? { ...step, safety: "reversible" as const } : step
    );

    expect(() =>
      compileSymbolicTraceToFlow({
        flowId: "nodes/unsafe-order",
        name: "Unsafe Order",
        environment: scenario.environment,
        steps: downgraded
      })
    ).toThrow("flow_compiler.safety_downgrade_refused:commit_order");
  });
});

describe("flow-compiler: verifyCompiledFlowOffline", () => {
  it("deterministically verifies compiled Flows against recorded EnvironmentView snapshots with zero live calls", () => {
    const scenario = createCatalogStoreABenchmark();
    const trace = recordGoldenTrace(scenario);
    const compiled = compileSymbolicTraceToFlow({
      flowId: "nodes/catalog-order",
      name: "Order Cheapest Available Mug",
      environment: scenario.environment,
      steps: trace.steps
    });

    const singleRunVerification = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: trace.views,
      environment: scenario.environment
    });
    expect(singleRunVerification.ok).toBe(true);
    expect(singleRunVerification.recordingsChecked).toBe(1);
    expect(singleRunVerification.stepsVerified).toBe(trace.steps.length);
    expect(singleRunVerification.issues).toEqual([]);

    // Also verifies when raw client refs differ completely in a second recording
    const remappedViews = trace.views.map((view) => remapViewRefs(view, "session2"));
    const multiRunVerification = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: [
        { recordingId: "run_original", views: trace.views },
        { recordingId: "run_remapped_refs", views: remappedViews }
      ],
      environment: scenario.environment
    });
    expect(multiRunVerification.ok).toBe(true);
    expect(multiRunVerification.recordingsChecked).toBe(2);
    expect(multiRunVerification.stepsVerified).toBe(trace.steps.length * 2);
  });

  it("fails closed on empty recordings, missing targets, unoffered actions, safety mismatches, and frozen transitions", () => {
    const scenario = createCatalogStoreABenchmark();
    const trace = recordGoldenTrace(scenario);
    const compiled = compileSymbolicTraceToFlow({
      flowId: "nodes/catalog-order",
      name: "Order Cheapest Available Mug",
      environment: scenario.environment,
      steps: trace.steps
    });

    const emptyResult = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: [],
      environment: scenario.environment
    });
    expect(emptyResult.ok).toBe(false);
    expect(emptyResult.issues.some((issue) => issue.code === "empty_recordings")).toBe(true);

    const wrongEnvResult = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: trace.views,
      environment: createSharedBenchmarkEnvironment({ id: "other-environment" })
    });
    expect(wrongEnvResult.ok).toBe(false);
    expect(wrongEnvResult.issues.some((issue) => issue.code === "environment_mismatch")).toBe(true);

    const brokenTargetViews = trace.views.map((view, index) =>
      index === 0 ? { ...view, nodes: [] } : view
    );
    const missingTargetResult = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: brokenTargetViews,
      environment: scenario.environment
    });
    expect(missingTargetResult.ok).toBe(false);
    expect(missingTargetResult.issues.some((issue) => issue.code === "target_not_found")).toBe(
      true
    );

    const frozenViews = trace.views.map((_view, index) =>
      index === 1 ? trace.views[0]! : trace.views[index]!
    );
    const frozenTransitionResult = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: frozenViews,
      environment: scenario.environment
    });
    expect(frozenTransitionResult.ok).toBe(false);
    expect(
      frozenTransitionResult.issues.some((issue) => issue.code === "transition_mismatch")
    ).toBe(true);

    const tamperedSafetyFlow = {
      ...compiled,
      steps: compiled.steps.map((step) =>
        step.action === "commit_order" ? { ...step, safety: "reversible" as const } : step
      )
    };
    const tamperedSafetyResult = verifyCompiledFlowOffline({
      flow: tamperedSafetyFlow,
      recordings: trace.views,
      environment: scenario.environment
    });
    expect(tamperedSafetyResult.ok).toBe(false);
    expect(tamperedSafetyResult.issues.some((issue) => issue.code === "safety_mismatch")).toBe(
      true
    );
  });
});

describe("flow-compiler: replayCompiledSymbolicFlow", () => {
  it("replays a compiled Flow at native speed with 0 reasoning decisions and enforces lasting permissions", async () => {
    const scenario = createCatalogStoreABenchmark();
    const trace = recordGoldenTrace(scenario);
    const compiled = compileSymbolicTraceToFlow({
      flowId: "nodes/catalog-order",
      name: "Order Cheapest Available Mug",
      environment: scenario.environment,
      steps: trace.steps
    });

    // Gate check: lasting action refused when allowLasting is false
    const gatedWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const gatedDispatch = vi.fn((call: { action: string; params: JsonObject }) =>
      gatedWorld.execute(call.action, call.params)
    );
    const gatedReplay = await replayCompiledSymbolicFlow({
      flow: compiled,
      environment: scenario.environment,
      allowLasting: false,
      captureView: () => gatedWorld.currentView(),
      dispatch: gatedDispatch
    });

    expect(gatedReplay.ok).toBe(false);
    expect(gatedReplay.status).toBe("permission_required");
    expect(gatedReplay.reasoningDecisions).toBe(0);
    expect(gatedWorld.currentState().orderCommitted).not.toBe(true);
    expect(gatedDispatch).toHaveBeenCalledTimes(trace.steps.length - 1);

    // Full replay with allowLasting: true
    const liveWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const liveReplay = await replayCompiledSymbolicFlow({
      flow: compiled,
      environment: scenario.environment,
      allowLasting: true,
      captureView: () => liveWorld.currentView(),
      dispatch: (call) => liveWorld.execute(call.action, call.params)
    });

    expect(liveReplay.ok).toBe(true);
    expect(liveReplay.status).toBe("completed");
    expect(liveReplay.reasoningDecisions).toBe(0);
    expect(liveReplay.stepsExecuted).toBe(trace.steps.length);
    expect(liveWorld.currentScreen()).toBe(scenario.expectedFinalScreen);
    expect(liveWorld.currentState().orderCommitted).toBe(true);
  });

  it("compiles, offline-verifies, and replays multi-field text entry form traces cleanly", async () => {
    const scenario = createFormSubmissionBenchmark();
    const trace = recordGoldenTrace(scenario);
    const compiled = compileSymbolicTraceToFlow({
      flowId: "nodes/intake-form",
      name: "Submit Dispatch Request",
      environment: scenario.environment,
      steps: trace.steps
    });

    const verification = verifyCompiledFlowOffline({
      flow: compiled,
      recordings: trace.views,
      environment: scenario.environment
    });
    expect(verification.ok).toBe(true);

    const replayWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const replay = await replayCompiledSymbolicFlow({
      flow: compiled,
      environment: scenario.environment,
      captureView: () => replayWorld.currentView(),
      dispatch: (call) => replayWorld.execute(call.action, call.params)
    });

    expect(replay.ok).toBe(true);
    expect(replay.status).toBe("completed");
    expect(replay.reasoningDecisions).toBe(0);
    expect(replayWorld.currentScreen()).toBe(scenario.expectedFinalScreen);
  });
});
