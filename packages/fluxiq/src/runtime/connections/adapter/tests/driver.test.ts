import { describe, expect, it, vi } from "vitest";
import {
  computeKnowledgePackDigest,
  contrastiveProofTreeSchema
} from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel,
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z
} from "@fluxiq/contracts/environment-nodes";
import {
  AUTH_PORTAL_RAW_SECRET_SEED,
  AUTH_PORTAL_VALID_PASSCODE,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark
} from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import type {
  SymbolicActionDispatchRequest,
  SymbolicFluxNodeTraceRecording,
  SymbolicLastingPermissionRequest
} from "../index.ts";
import {
  authorizeSymbolicAction,
  createSymbolicActScope,
  createSymbolicFluxNodeDriver,
  createSymbolicRepeatGuard,
  runSymbolicFluxNode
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

function whenClause(
  factAtom: FactAtom,
  expectedTruth?: "true" | "false" | "unknown"
): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function makeTransitionRule(
  id: string,
  name: string,
  when: readonly ConditionClause[],
  action: string,
  target: FactTerm,
  safety: ActionSafetyLevel,
  params?: Readonly<Record<string, FactTerm>>
): TransitionRule {
  return {
    kind: "transition",
    id,
    name,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 5,
      distinctContextCount: 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["adapter-test-pack"],
      logicalCounterexampleIds: [],
      source: "adapter-test-pack"
    },
    when: [...when],
    do: {
      action,
      target,
      ...(params !== undefined ? { params: { ...params } } : {})
    },
    expect: [],
    safety,
    enabled: true
  };
}

function buildAdapterTestPack(): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.adapter.test-l2",
    version: "0.1.0",
    name: "Adapter Test L2 Pack",
    description: "Domain-neutral L2 pack for FluxNode symbolic adapter tests.",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [
      {
        id: "l2.lex.confirm-verification",
        concept: "confirm_verification",
        surfaceForms: ["confirm verification", "verify now", "unlock access"],
        polarity: "positive",
        partOfSpeech: "phrase",
        layer: "l2_environment",
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 1,
        source: "adapter-test-pack"
      }
    ],
    rules: [
      makeTransitionRule(
        "l2.trans.open-catalog-item",
        "Open available flat catalog item",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("node_attr", v("item", "nodeId"), lit("role"), lit("catalog_item"))),
          whenClause(atom("node_attr", v("item", "nodeId"), lit("price"), v("price", "number"))),
          whenClause(atom("phrase_concept", v("item", "nodeId"), lit("available"), lit("positive"))),
          whenClause(atom("offers_action", v("item", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("item", "nodeId")), "unknown")
        ],
        "activate",
        v("item", "nodeId"),
        "read_only"
      ),
      makeTransitionRule(
        "l2.trans.add-to-cart",
        "Activate add-to-cart control",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("add_to_cart"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible"
      ),
      makeTransitionRule(
        "l2.trans.commit-order",
        "Commit authorized financial order",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("confirm_order"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("commit_order"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown")
        ],
        "commit_order",
        v("ctrl", "nodeId"),
        "lasting"
      ),
      makeTransitionRule(
        "l2.trans.enter-auth-credential",
        "Enter credential at authentication gate",
        [
          whenClause(atom("view_state", lit("auth_gate"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("credential_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("required"))),
          whenClause(atom("offers_action", v("field", "nodeId"), lit("enter_text"))),
          whenClause(atom("input_binding", lit("passcode"), v("code", "string")))
        ],
        "enter_text",
        v("field", "nodeId"),
        "reversible",
        { text: v("code", "string") }
      ),
      makeTransitionRule(
        "l2.trans.submit-auth-gate",
        "Submit authentication verification after entering credential",
        [
          whenClause(atom("view_state", lit("auth_gate"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("credential_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("entered"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("confirm_verification"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible"
      ),
      makeTransitionRule(
        "l2.trans.open-matching-item",
        "Activate item matching targetQuery binding",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("input_binding", lit("targetQuery"), v("query", "string"))),
          whenClause(atom("matches_query", v("item", "nodeId"), v("query", "string"))),
          whenClause(atom("offers_action", v("item", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("item", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("item", "nodeId"),
        "read_only"
      )
    ]
  };
  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}

const adapterTestPack = buildAdapterTestPack();

const catalogPurchaseGoal: GoalSpec = {
  id: "purchase-cheapest-available-item",
  kind: "achieve_facts",
  facts: [whenClause(atom("workflow_status", lit("completed")))],
  constraints: [{ field: "available", operator: "eq", value: lit(true) }],
  select: {
    targetVar: "item",
    orderBy: "price",
    direction: "asc"
  }
};

describe("Symbolic FluxNode adapter", () => {
  it("achieves goal with llmCalls: 0, captures recordings, verifies offlineEngine: true, and replays on attempt 2 with 0 reasoning decisions", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, adapterTestPack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);

    const savedTraces: SymbolicFluxNodeTraceRecording[] = [];
    const permissionRequests: SymbolicLastingPermissionRequest[] = [];
    const verifyOffline = vi.fn(async (recordings: readonly SymbolicFluxNodeTraceRecording[]) => {
      expect(recordings).toHaveLength(3);
      for (const rec of recordings) {
        expect(() => contrastiveProofTreeSchema.parse(rec.proofTree)).not.toThrow();
        expect(rec.beforeStateSignature).not.toBe(rec.afterStateSignature);
        expect(rec.diff.afterSnapshotId).toBeTruthy();
      }
      return { ok: true, checkedSteps: recordings.length, summary: "All 3 transitions verified." };
    });

    const driver = createSymbolicFluxNodeDriver({
      options: { reasoner: "symbolic", offlineEngine: true, recordings: true },
      verifyOffline
    });

    const attempt1 = await driver.run({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      getView: () => world.currentView(),
      dispatch: (req) => world.execute(req.action, req.params),
      onLastingPermission: (request) => {
        permissionRequests.push(request);
        return { allowed: true };
      },
      onSaveRecording: (recordings) => {
        savedTraces.push(...recordings);
      }
    });

    expect(attempt1.status).toBe("achieved");
    expect(attempt1.endingCode).toBe("achieved");
    expect(attempt1.path).toBe("explored");
    expect(attempt1.llmCalls).toBe(0);
    expect(attempt1.reasoningDecisions).toBe(4);
    expect(attempt1.recordings).toHaveLength(3);
    expect(attempt1.proofTrees).toHaveLength(4);
    expect(attempt1.offline).toEqual({
      status: "verified",
      checkedRecordings: 3,
      summary: "All 3 transitions verified."
    });
    expect(verifyOffline).toHaveBeenCalledTimes(1);
    expect(permissionRequests).toHaveLength(1);
    expect(permissionRequests[0]?.action).toBe("commit_order");
    expect(permissionRequests[0]?.lastingClass).toBe("money");
    expect(savedTraces).toHaveLength(3);
    expect(world.currentScreen()).toBe("order_confirmed");
    expect(world.currentState().basketItem).toBe("mug");

    // Attempt 2: native replay fast path -> 0 reasoning decisions, 0 LLM calls, skips offline engine only on clean replay
    const replayWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const replayDispatch = vi.fn((req: SymbolicActionDispatchRequest) =>
      replayWorld.execute(req.action, req.params)
    );
    const replayOffline = vi.fn(async () => ({ ok: true }));

    const attempt2 = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      options: { reasoner: "symbolic", offlineEngine: true },
      getView: () => replayWorld.currentView(),
      dispatch: replayDispatch,
      verifyOffline: replayOffline,
      savedReplay: {
        replay: () => {
          const scriptResult = replayWorld.runScript([
            { action: "activate", params: { target: "a-item-mug" } },
            { action: "activate", params: { target: "a-add-mug" } },
            { action: "commit_order", params: { target: "a-commit-order" } }
          ]);
          expect(scriptResult.every((step) => step.ok)).toBe(true);
          return {
            ok: true,
            finalView: replayWorld.currentView()
          };
        }
      }
    });

    expect(attempt2.status).toBe("achieved");
    expect(attempt2.path).toBe("replayed");
    expect(attempt2.reasoningDecisions).toBe(0);
    expect(attempt2.llmCalls).toBe(0);
    expect(attempt2.offline.status).toBe("skipped_clean_replay");
    expect(replayDispatch).not.toHaveBeenCalled();
    expect(replayOffline).not.toHaveBeenCalled();
    expect(replayWorld.currentScreen()).toBe("order_confirmed");
  });

  it("refuses unpermitted lasting act (commit_order) BEFORE dispatch when port is absent or denies", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, adapterTestPack], scenario.environment);

    // Case 1: No permission port provided -> fail-closed waiting_for_person BEFORE dispatch
    const worldNoPort = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const dispatchedActionsNoPort: string[] = [];

    const outcomeNoPort = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      getView: () => worldNoPort.currentView(),
      dispatch: (req) => {
        dispatchedActionsNoPort.push(req.action);
        return worldNoPort.execute(req.action, req.params);
      },
      verifyOffline: () => ({ ok: true })
    });

    expect(outcomeNoPort.status).toBe("waiting_for_person");
    expect(outcomeNoPort.endingCode).toBe("permission_refused");
    expect(outcomeNoPort.permissionRefusal?.actKey).toBeTruthy();
    expect(outcomeNoPort.permissionRefusal?.lastingClass).toBe("money");
    expect(dispatchedActionsNoPort).toEqual(["activate", "activate"]);
    expect(dispatchedActionsNoPort).not.toContain("commit_order");
    expect(worldNoPort.currentScreen()).toBe("basket_review");

    // Case 2: Permission port explicitly refuses -> permission_refused BEFORE dispatch
    const worldDenied = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const dispatchedActionsDenied: string[] = [];

    const outcomeDenied = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      getView: () => worldDenied.currentView(),
      dispatch: (req) => {
        dispatchedActionsDenied.push(req.action);
        return worldDenied.execute(req.action, req.params);
      },
      onLastingPermission: () => ({
        allowed: false,
        reason: "Person declined financial charge."
      }),
      verifyOffline: () => ({ ok: true })
    });

    expect(outcomeDenied.status).toBe("permission_refused");
    expect(outcomeDenied.endingCode).toBe("permission_refused");
    expect(outcomeDenied.reason).toContain("Person declined financial charge.");
    expect(dispatchedActionsDenied).toEqual(["activate", "activate"]);
    expect(dispatchedActionsDenied).not.toContain("commit_order");
    expect(worldDenied.currentScreen()).toBe("basket_review");
  });

  it("enforces fail-closed dynamic environment.lastingAct and safety: 'lasting' triggers", async () => {
    const dynamicEnv = defineEnvironment({
      id: "dynamic-lasting-env",
      title: "Dynamic Lasting Env",
      runtime: "dynamic-lasting",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        trigger: {
          description: "Trigger a control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      lastingAct: (call) =>
        call.nodes.target?.label === "Delete Account" ? "delete" : undefined,
      guidance: { instructions: "Operate controls." },
      words: { view: "screen", node: "item" }
    });

    const actScope = createSymbolicActScope();
    const dynamicRefusal = await authorizeSymbolicAction({
      environment: dynamicEnv,
      action: "trigger",
      targetNode: {
        nodeId: "n_delete",
        childIds: [],
        attributes: { role: "control", label: "Delete Account" },
        actions: ["trigger"],
        secretAttributeNames: []
      },
      safety: "reversible",
      actScope
    });
    expect(dynamicRefusal.allowed).toBe(false);
    if (!dynamicRefusal.allowed) {
      expect(dynamicRefusal.lastingClass).toBe("delete");
      expect(dynamicRefusal.status).toBe("waiting_for_person");
    }

    const safetyRefusal = await authorizeSymbolicAction({
      environment: dynamicEnv,
      action: "trigger",
      targetNode: {
        nodeId: "n_plain",
        childIds: [],
        attributes: { role: "control", label: "Submit" },
        actions: ["trigger"],
        secretAttributeNames: []
      },
      safety: "lasting",
      actScope
    });
    expect(safetyRefusal.allowed).toBe(false);
    if (!safetyRefusal.allowed) {
      expect(safetyRefusal.lastingClass).toBe("lasting");
      expect(safetyRefusal.status).toBe("waiting_for_person");
    }
  });

  it("forbids a permitted lasting act from executing twice (actScope anti-double-act)", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, adapterTestPack], scenario.environment);
    const sharedActScope = createSymbolicActScope();

    // Advance world directly to basket_review where commit_order is the immediate step
    const world1 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    world1.execute("activate", { target: "a-item-mug" });
    world1.execute("activate", { target: "a-add-mug" });

    let commitDispatchCount = 0;
    const permissionPort = vi.fn(() => ({ allowed: true }));

    const run1 = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      actScope: sharedActScope,
      getView: () => world1.currentView(),
      dispatch: (req) => {
        if (req.action === "commit_order") commitDispatchCount += 1;
        return world1.execute(req.action, req.params);
      },
      onLastingPermission: permissionPort,
      verifyOffline: () => ({ ok: true })
    });

    expect(run1.status).toBe("achieved");
    expect(commitDispatchCount).toBe(1);
    expect(sharedActScope.sentKeys()).toHaveLength(1);

    // Second attempt sharing the same actScope (e.g. lost answer / re-entry on basket_review):
    // MUST refuse commit_order BEFORE consulting permission port and BEFORE dispatch!
    const world2 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    world2.execute("activate", { target: "a-item-mug" });
    world2.execute("activate", { target: "a-add-mug" });

    const run2 = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      actScope: sharedActScope,
      getView: () => world2.currentView(),
      dispatch: (req) => {
        if (req.action === "commit_order") commitDispatchCount += 1;
        return world2.execute(req.action, req.params);
      },
      onLastingPermission: permissionPort,
      verifyOffline: () => ({ ok: true })
    });

    expect(run2.status).toBe("permission_refused");
    expect(run2.endingCode).toBe("double_lasting_act_refused");
    expect(commitDispatchCount).toBe(1);
    expect(permissionPort).toHaveBeenCalledTimes(1);
    expect(world2.currentScreen()).toBe("basket_review");
  });

  it("refuses exact repeat on unchanged view and short cycles via repeatGuard while allowing action.repeatable", async () => {
    const repeatableEnv = defineEnvironment({
      id: "repeat-test-env",
      title: "Repeat Test Env",
      runtime: "repeat-test",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        activate: {
          description: "Non-repeatable control activation.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        },
        step_counter: {
          description: "Explicitly repeatable action.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view",
          repeatable: true
        }
      },
      guidance: { instructions: "Operate controls." },
      words: { view: "screen", node: "item" }
    });

    const guard = createSymbolicRepeatGuard();
    guard.record({
      stepIndex: 0,
      action: "activate",
      targetNodeId: "n_btn",
      params: {},
      beforeStateSignature: "sig_a",
      afterStateSignature: "sig_a"
    });

    const exactRepeat = guard.check({
      environment: repeatableEnv,
      action: "activate",
      targetNodeId: "n_btn",
      params: {},
      stateSignature: "sig_a"
    });
    expect(exactRepeat.allowed).toBe(false);
    if (!exactRepeat.allowed) {
      expect(exactRepeat.code).toBe("exact_repeat_unchanged_state");
      expect(exactRepeat.priorStepIndex).toBe(0);
    }

    // Repeatable action on unchanged state is permitted
    guard.record({
      stepIndex: 1,
      action: "step_counter",
      targetNodeId: "n_stepper",
      params: {},
      beforeStateSignature: "sig_a",
      afterStateSignature: "sig_a"
    });
    const repeatableVerdict = guard.check({
      environment: repeatableEnv,
      action: "step_counter",
      targetNodeId: "n_stepper",
      params: {},
      stateSignature: "sig_a"
    });
    expect(repeatableVerdict).toEqual({ allowed: true });

    // Short cycle A -> B -> A returning to same action on A is blocked
    guard.record({
      stepIndex: 2,
      action: "activate",
      targetNodeId: "n_go_b",
      params: {},
      beforeStateSignature: "sig_a",
      afterStateSignature: "sig_b"
    });
    guard.record({
      stepIndex: 3,
      action: "activate",
      targetNodeId: "n_go_a",
      params: {},
      beforeStateSignature: "sig_b",
      afterStateSignature: "sig_a"
    });
    const shortCycle = guard.check({
      environment: repeatableEnv,
      action: "activate",
      targetNodeId: "n_go_b",
      params: {},
      stateSignature: "sig_a"
    });
    expect(shortCycle.allowed).toBe(false);
    if (!shortCycle.allowed) {
      expect(shortCycle.code).toBe("short_cycle_detected");
      expect(shortCycle.priorStepIndex).toBe(2);
    }

    // End-to-end inside runSymbolicFluxNode: unchanged view repeat is refused BEFORE second dispatch
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, adapterTestPack], scenario.environment);
    const frozenWorld = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    let dispatchCount = 0;

    const dispatchedTargets: string[] = [];
    const repeatRun = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      getView: () => frozenWorld.currentView(),
      dispatch: (req) => {
        dispatchCount += 1;
        dispatchedTargets.push(`${req.action}::${req.targetNodeId ?? "view"}`);
        // Unresponsive control: returns the exact same unchanged view
        return { ok: true, view: frozenWorld.currentView() };
      },
      // Simulate a planner / teacher that proposes the same action again without history suppression
      decideStep: (stepInput) =>
        decideNextSymbolicStep({
          ...stepInput,
          history: []
        }),
      verifyOffline: () => ({ ok: true })
    });

    expect(repeatRun.status).toBe("failed");
    expect(repeatRun.endingCode).toBe("exact_repeat_unchanged_state");
    expect(repeatRun.repeatGuardRefusal?.code).toBe("exact_repeat_unchanged_state");
    // Repeat-guard fallback tries each distinct untried candidate once, never dispatching a duplicate target.
    expect(dispatchCount).toBe(2);
    expect(new Set(dispatchedTargets).size).toBe(dispatchCount);
  });

  it("fails the run with endingCode 'offline_engine_failed' when verifyOffline fails or is missing under offlineEngine: true", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, adapterTestPack], scenario.environment);

    // Case 1: verifyOffline explicitly fails
    const world1 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const onSave = vi.fn();

    const failedOffline = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      options: { offlineEngine: true },
      getView: () => world1.currentView(),
      dispatch: (req) => world1.execute(req.action, req.params),
      onLastingPermission: () => ({ allowed: true }),
      verifyOffline: () => ({
        ok: false,
        failedStepIndex: 1,
        reason: "Offline replay diverged on step 1 diff."
      }),
      onSaveRecording: onSave
    });

    expect(failedOffline.status).toBe("failed");
    expect(failedOffline.endingCode).toBe("offline_engine_failed");
    expect(failedOffline.offline).toEqual({
      status: "failed",
      failedStepIndex: 1,
      reason: "Offline replay diverged on step 1 diff."
    });
    expect(onSave).not.toHaveBeenCalled();

    // Case 2: verifyOffline omitted while offlineEngine is enabled -> fail-closed (never silently skip!)
    const world2 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const missingVerifier = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      options: { offlineEngine: true },
      getView: () => world2.currentView(),
      dispatch: (req) => world2.execute(req.action, req.params),
      onLastingPermission: () => ({ allowed: true })
    });

    expect(missingVerifier.status).toBe("failed");
    expect(missingVerifier.endingCode).toBe("offline_engine_failed");

    // Case 3: offlineEngine explicitly disabled by setting -> succeeds and states disabled_by_setting plainly
    const world3 = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const disabledOffline = await runSymbolicFluxNode({
      environment: scenario.environment,
      kb,
      goal: catalogPurchaseGoal,
      options: { offlineEngine: false },
      getView: () => world3.currentView(),
      dispatch: (req) => world3.execute(req.action, req.params),
      onLastingPermission: () => ({ allowed: true })
    });

    expect(disabledOffline.status).toBe("achieved");
    expect(disabledOffline.offline.status).toBe("disabled_by_setting");
  });

  it("pauses cleanly on KnowledgeGap with proofTrees and strips secrets from captured recordings", async () => {
    // KnowledgeGap pause (empty L2 pack -> no rule matches catalog screen)
    const catalogScenario = createCatalogStoreABenchmark();
    const globalOnlyKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], catalogScenario.environment);
    const catalogWorld = new SyntheticWorld(catalogScenario.environment, catalogScenario.worldSpec);

    const gapOutcome = await runSymbolicFluxNode({
      environment: catalogScenario.environment,
      kb: globalOnlyKb,
      goal: catalogPurchaseGoal,
      getView: () => catalogWorld.currentView(),
      dispatch: (req) => catalogWorld.execute(req.action, req.params),
      verifyOffline: () => ({ ok: true })
    });

    expect(gapOutcome.status).toBe("waiting_for_person");
    expect(gapOutcome.endingCode).toBe("waiting_for_person");
    expect(gapOutcome.gap).toBeDefined();
    expect(gapOutcome.reason).toContain("How should this run proceed");
    expect(gapOutcome.proofTrees).toHaveLength(1);
    expect(gapOutcome.llmCalls).toBe(0);
    expect(gapOutcome.teacherCalls).toBe(0);
    expect(gapOutcome.teacherResolutions).toBe(0);

    // Repair path + secret stripping on Auth Detour Portal
    const authScenario = createAuthDetourPortalBenchmark();
    const authKb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, adapterTestPack],
      authScenario.environment
    );
    const authWorld = new SyntheticWorld(authScenario.environment, authScenario.worldSpec);
    const verifyOffline = vi.fn(() => ({ ok: true }));

    const authOutcome = await runSymbolicFluxNode({
      environment: authScenario.environment,
      kb: authKb,
      goal: {
        id: "open-restricted-ledger",
        kind: "achieve_facts",
        facts: [whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))],
        inputBindings: {
          targetQuery: "treasury ledger",
          passcode: AUTH_PORTAL_VALID_PASSCODE
        }
      },
      savedReplay: {
        replay: () => ({ ok: false, needsRepair: true, reason: "Unexpected auth detour screen." })
      },
      getView: () => authWorld.currentView(),
      dispatch: (req) => authWorld.execute(req.action, req.params),
      verifyOffline
    });

    expect(authOutcome.status).toBe("achieved");
    expect(authOutcome.path).toBe("repaired");
    expect(authOutcome.offline.status).toBe("verified");
    expect(verifyOffline).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(authOutcome.recordings)).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);
  });
});
