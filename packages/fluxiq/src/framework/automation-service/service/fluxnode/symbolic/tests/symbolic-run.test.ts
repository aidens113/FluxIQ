// End-to-end tests proving FluxIQ's single FluxNode entry (`runFluxNode`) routes
// `reasoner: "symbolic"` to `runSymbolicFluxNode` while preserving scope permissions,
// repeatPolicy, secret stripping, settings provenance, fail-closed offline verification,
// and untouched default `"llm"` routing.
import { computeKnowledgePackDigest, type ActionSafetyLevel, type ConditionClause, type FactAtom, type FactTerm, type GoalSpec, type KnowledgePack, type KnowledgePackDigestInput, type TransitionRule } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { parseFluxNodeRunEvent, parseFluxNodeRunResult, parseFluxNodeSpec, type FluxNodeRunEvent, type FluxNodeRunResult, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0, compileKnowledgeBase, decideNextSymbolicStep, type SymbolicFluxNodeTraceRecording } from "../../../../../../runtime/connections/index.ts";
import { SyntheticWorld, createCatalogStoreABenchmark } from "../../../../../../runtime/connections/benchmarks/index.ts";
import { automationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import type { AutomationStudioService } from "../../../../service.ts";
import { FluxNodeRun } from "../../fluxnode-run.ts";
import type { FluxNodeRegisteredSpec } from "../../owner-flows.ts";
import { runFluxNode, type FluxNodeRunContext, type FluxNodeSymbolicRuntimePort, type FluxNodeSymbolicRuntimeRequest } from "../../run-fluxnode.ts";
import { deriveSymbolicRepeatGuardConfig } from "../index.ts";

const RESUME_HANDLE = "resume_handle_symbolic_test_0001";
const TEST_PROJECT_ID = "proj.symbolic";
const TEST_FLOW_ID = "flow.symbolic";
const TEST_FLOW_PATH = "nodes/shop/buy-cheapest";
const TEST_SPEC_HASH = "a".repeat(64);
const RAW_SECRET = "sym_secret_token_do_not_leak_98765";

function lit(value: string | number | boolean | null): FactTerm { return { kind: "literal", value }; }
function v(name: string, valueType?: string): FactTerm { return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name }; }
function atom(predicate: string, ...args: FactTerm[]): FactAtom { return { predicate, args }; }
function whenClause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function makeTransitionRule(
  id: string,
  name: string,
  when: readonly ConditionClause[],
  action: string,
  target: FactTerm,
  safety: ActionSafetyLevel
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
      supportIds: ["fluxnode-symbolic-test"],
      logicalCounterexampleIds: [],
      source: "fluxnode-symbolic-test"
    },
    when: [...when],
    do: { action, target },
    expect: [],
    safety,
    enabled: true
  };
}

function buildCatalogL2Pack(): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.fluxnode-symbolic.test-l2",
    version: "0.1.0",
    name: "FluxNode Symbolic Test L2",
    description: "Minimal domain-neutral L2 pack for FluxNode symbolic wiring tests.",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [
      makeTransitionRule(
        "l2.trans.open-item",
        "Open available catalog item",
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
        "l2.trans.add-item",
        "Add selected item to basket",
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
        "Commit lasting order",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("confirm_order"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("commit_order"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown")
        ],
        "commit_order",
        v("ctrl", "nodeId"),
        "lasting"
      )
    ]
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

const catalogL2Pack = buildCatalogL2Pack();

const catalogPurchaseGoal: GoalSpec = {
  id: "purchase-cheapest-available-item",
  kind: "achieve_facts",
  facts: [whenClause(atom("workflow_status", lit("completed")))],
  constraints: [{ field: "available", operator: "eq", value: lit(true) }],
  select: { targetVar: "item", orderBy: "price", direction: "asc" }
};

function makeSpec(over: Partial<FluxNodeSpecInput> = {}) {
  const input: FluxNodeSpecInput = {
    name: "shop.buy-cheapest",
    runtime: "catalog",
    goal: "Buy the cheapest available item.",
    goalSpec: catalogPurchaseGoal,
    start: "catalog://home",
    scope: { acts: ["money"] },
    hasCheck: false,
    options: { reasoner: "symbolic", offlineEngine: true, recordings: true },
    ...over
  };
  const parsed = parseFluxNodeSpec(input);
  if (!parsed.ok) {
    throw new Error(`Invalid test FluxNodeSpec: ${JSON.stringify(parsed.issues)}`);
  }
  return parsed.value;
}

function makeFixture(given: {
  specOver?: Partial<FluxNodeSpecInput>;
  inputs?: JsonObject;
  secretValues?: readonly string[];
  runOptions?: FluxNodeRun["carried"]["options"];
  runOverrides?: FluxNodeRun["carried"]["overrides"];
  symbolic?: FluxNodeSymbolicRuntimePort;
  llmImpl?: ReturnType<typeof vi.fn>;
}) {
  const spec = makeSpec(given.specOver);
  const registered: FluxNodeRegisteredSpec = {
    name: spec.name,
    specHash: TEST_SPEC_HASH,
    spec,
    projectId: TEST_PROJECT_ID,
    flowId: TEST_FLOW_ID,
    flowPath: TEST_FLOW_PATH,
    registeredAt: 1_000
  };
  const run = new FluxNodeRun(
    "fnr-symbolic-1",
    {
      name: spec.name,
      specHash: TEST_SPEC_HASH,
      projectId: TEST_PROJECT_ID,
      flowId: TEST_FLOW_ID,
      flowPath: TEST_FLOW_PATH
    },
    {
      inputs: given.inputs ?? {},
      ...(given.runOptions !== undefined ? { options: given.runOptions } : {}),
      ...(given.runOverrides !== undefined ? { overrides: given.runOverrides } : {})
    },
    "/api/fluxnodes/runs/fnr-symbolic-1/events",
    () => 2_000,
    given.secretValues ?? []
  );

  const generateFlowBootstrapAdaptation = given.llmImpl ?? vi.fn(async () => {
    throw new Error("LLM path must not be invoked when reasoner is symbolic.");
  });
  const instruct = vi.fn(async () => undefined);
  const service = {
    conversations: { available: false },
    buildCancellation: { cancel: () => true },
    generateFlowBootstrapAdaptation
  } as unknown as AutomationStudioService;

  const context: FluxNodeRunContext = {
    service,
    flows: { instruct },
    modelCaller: { actorUserId: "test.user", actorSessionId: "test.session" },
    startLocationOf: (s) => s.start,
    personWaitMs: 5_000,
    ...(given.symbolic !== undefined ? { symbolic: given.symbolic } : {}),
    now: () => 2_000
  };

  return { spec, registered, run, context, generateFlowBootstrapAdaptation, instruct };
}

function expectValidContract(run: FluxNodeRun, result: FluxNodeRunResult): FluxNodeRunEvent[] {
  run.end(result);
  const events = run.eventsAfter(0);
  for (const event of events) {
    expect(parseFluxNodeRunEvent(event), JSON.stringify(event)).toMatchObject({ ok: true });
  }
  expect(events.map((event) => event.seq)).toEqual(events.map((_e, idx) => idx + 1));
  expect(events.at(-1)?.type).toBe("ended");
  const parsedResult = parseFluxNodeRunResult(result);
  expect(parsedResult.ok, JSON.stringify(parsedResult)).toBe(true);
  return events;
}

describe("FluxNode symbolic reasoner wiring", () => {
  it("routes reasoner: 'symbolic' through runFluxNode to runSymbolicFluxNode with $0.00 spend and offlineEngine: true", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, catalogL2Pack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const saved: SymbolicFluxNodeTraceRecording[] = [];
    const verifyOffline = vi.fn(async (recordings: readonly SymbolicFluxNodeTraceRecording[]) => ({
      ok: true,
      checkedSteps: recordings.length,
      summary: `Verified ${recordings.length} symbolic transitions.`
    }));
    const seenRequests: FluxNodeSymbolicRuntimeRequest[] = [];

    const symbolic: FluxNodeSymbolicRuntimePort = {
      prepare: (request) => {
        seenRequests.push(request);
        return {
          environment: scenario.environment,
          kb,
          getView: () => world.currentView(),
          dispatch: (req) => world.execute(req.action, req.params),
          verifyOffline,
          onSaveRecording: (recordings) => {
            saved.push(...recordings);
          }
        };
      }
    };

    const fixture = makeFixture({
      symbolic,
      runOverrides: { repeatPolicy: { mode: "relaxed" } }
    });
    const outcome = await runFluxNode(
      fixture.context,
      fixture.run,
      fixture.registered,
      RESUME_HANDLE
    );
    const events = expectValidContract(fixture.run, outcome.result);

    expect(fixture.generateFlowBootstrapAdaptation).not.toHaveBeenCalled();
    expect(fixture.instruct).toHaveBeenCalledTimes(1);
    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]?.permittedActs).toEqual(["money"]);
    expect(seenRequests[0]?.permittedConsequences).toEqual(["move_money"]);
    expect(seenRequests[0]?.repeatPolicy).toEqual({ mode: "relaxed" });
    expect(outcome.result.status).toBe("achieved");
    expect(outcome.result.path).toBe("explored");
    expect(outcome.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(outcome.result.offline).toMatchObject({
      ran: true,
      verdict: "Every recording passed.",
      passed: 3,
      failed: 0,
      notCovered: 0
    });
    expect(outcome.result.settings?.["reasoner"]).toMatchObject({
      value: "symbolic",
      setBy: "fluxnode"
    });
    expect(outcome.result.settings?.["repeatPolicy.mode"]).toMatchObject({
      value: "relaxed",
      setBy: "run"
    });
    expect(verifyOffline).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(3);
    expect(world.currentScreen()).toBe("order_confirmed");
    expect(events.some((event) => event.type === "offline" && event.phase === "ended")).toBe(true);
  });

  it("pauses cleanly without executing an unpermitted lasting act even if host callback approves", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, catalogL2Pack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const dispatched: string[] = [];
    const hostPermission = vi.fn(() => ({ allowed: true }));

    const symbolic: FluxNodeSymbolicRuntimePort = {
      prepare: () => ({
        environment: scenario.environment,
        kb,
        getView: () => world.currentView(),
        dispatch: (req) => {
          dispatched.push(req.action);
          return world.execute(req.action, req.params);
        },
        onLastingPermission: hostPermission,
        verifyOffline: () => ({ ok: true })
      })
    };

    const fixture = makeFixture({
      specOver: { scope: { acts: [] } },
      symbolic
    });
    const outcome = await runFluxNode(
      fixture.context,
      fixture.run,
      fixture.registered,
      RESUME_HANDLE
    );
    expectValidContract(fixture.run, outcome.result);

    expect(fixture.generateFlowBootstrapAdaptation).not.toHaveBeenCalled();
    expect(outcome.result.status).toBe("waiting_for_person");
    expect(outcome.result.waitingReason).toBe("person");
    expect(outcome.result.resumeHandle).toBe(RESUME_HANDLE);
    expect(outcome.result.waitingFor).toContain("scope.acts");
    expect(outcome.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(dispatched).toEqual(["activate", "activate"]);
    expect(dispatched).not.toContain("commit_order");
    expect(hostPermission).not.toHaveBeenCalled();
    expect(world.currentScreen()).toBe("basket_review");
  });

  it("fails closed without dispatching when host permission explicitly denies a scope-permitted act", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, catalogL2Pack], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const dispatched: string[] = [];

    const symbolic: FluxNodeSymbolicRuntimePort = {
      prepare: () => ({
        environment: scenario.environment,
        kb,
        getView: () => world.currentView(),
        dispatch: (req) => {
          dispatched.push(req.action);
          return world.execute(req.action, req.params);
        },
        onLastingPermission: () => ({
          allowed: false,
          waitForPerson: false,
          reason: "Denied by host policy."
        }),
        verifyOffline: () => ({ ok: true })
      })
    };

    const fixture = makeFixture({
      specOver: { scope: { acts: ["money"] } },
      symbolic
    });
    const outcome = await runFluxNode(
      fixture.context,
      fixture.run,
      fixture.registered,
      RESUME_HANDLE
    );
    expectValidContract(fixture.run, outcome.result);

    expect(outcome.result.status).toBe("failed");
    expect(outcome.result.endingCode).toBe("run_failed");
    expect(outcome.result.endingCause).toContain("Denied by host policy.");
    expect(outcome.result.resumeHandle).toBeUndefined();
    expect(dispatched).not.toContain("commit_order");
  });

  it("fails closed with endingCode 'offline_engine_failed' when verifyOffline fails or is omitted under offlineEngine: true", async () => {
    const scenario = createCatalogStoreABenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, catalogL2Pack], scenario.environment);

    // Case 1: verifyOffline explicitly returns { ok: false }
    const worldFail = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const onSave = vi.fn();
    const fixtureFail = makeFixture({
      symbolic: {
        prepare: () => ({
          environment: scenario.environment,
          kb,
          getView: () => worldFail.currentView(),
          dispatch: (req) => worldFail.execute(req.action, req.params),
          verifyOffline: () => ({
            ok: false,
            failedStepIndex: 1,
            reason: "Offline replay diverged on step 1."
          }),
          onSaveRecording: onSave
        })
      }
    });
    const failedOutcome = await runFluxNode(
      fixtureFail.context,
      fixtureFail.run,
      fixtureFail.registered,
      RESUME_HANDLE
    );
    expectValidContract(fixtureFail.run, failedOutcome.result);

    expect(failedOutcome.result.status).toBe("failed");
    expect(failedOutcome.result.endingCode).toBe("offline_engine_failed");
    expect(failedOutcome.result.endingCause).toContain("Offline replay diverged on step 1.");
    expect(failedOutcome.result.resumeHandle).toBeUndefined();
    expect(failedOutcome.result.offline).toMatchObject({
      ran: true,
      failed: 1,
      passed: 0
    });
    expect(failedOutcome.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(onSave).not.toHaveBeenCalled();

    // Case 2: verifyOffline omitted while offlineEngine is enabled -> fail closed
    const worldMissing = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const fixtureMissing = makeFixture({
      symbolic: {
        prepare: () => ({
          environment: scenario.environment,
          kb,
          getView: () => worldMissing.currentView(),
          dispatch: (req) => worldMissing.execute(req.action, req.params)
        })
      }
    });
    const missingOutcome = await runFluxNode(
      fixtureMissing.context,
      fixtureMissing.run,
      fixtureMissing.registered,
      RESUME_HANDLE
    );
    expectValidContract(fixtureMissing.run, missingOutcome.result);

    expect(missingOutcome.result.status).toBe("failed");
    expect(missingOutcome.result.endingCode).toBe("offline_engine_failed");

    // Case 3: offlineEngine explicitly disabled by setting -> succeeds with plain note
    const worldDisabled = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const fixtureDisabled = makeFixture({
      specOver: { options: { reasoner: "symbolic", offlineEngine: false } },
      symbolic: {
        prepare: () => ({
          environment: scenario.environment,
          kb,
          getView: () => worldDisabled.currentView(),
          dispatch: (req) => worldDisabled.execute(req.action, req.params)
        })
      }
    });
    const disabledOutcome = await runFluxNode(
      fixtureDisabled.context,
      fixtureDisabled.run,
      fixtureDisabled.registered,
      RESUME_HANDLE
    );
    expectValidContract(fixtureDisabled.run, disabledOutcome.result);

    expect(disabledOutcome.result.status).toBe("achieved");
    expect(disabledOutcome.result.offline?.ran).toBe(false);
    expect(disabledOutcome.result.offline?.note).toContain("offlineEngine: false");
  });

  it("fails closed clearly without invoking LLM when reasoner: 'symbolic' has no context.symbolic", async () => {
    const fixture = makeFixture({});
    const outcome = await runFluxNode(
      fixture.context,
      fixture.run,
      fixture.registered,
      RESUME_HANDLE
    );
    expectValidContract(fixture.run, outcome.result);

    expect(fixture.generateFlowBootstrapAdaptation).not.toHaveBeenCalled();
    expect(outcome.result.status).toBe("failed");
    expect(outcome.result.endingCode).toBe("run_failed");
    expect(outcome.result.endingCause).toContain("symbolic_runtime_unavailable");
    expect(outcome.result.resumeHandle).toBeUndefined();
    expect(outcome.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });
    expect(outcome.result.settings?.["reasoner"]).toMatchObject({
      value: "symbolic",
      setBy: "fluxnode"
    });
  });

  it("strips secret inputs before entering the symbolic driver while keeping them available via run-secrets inside dispatch", async () => {
    const env = defineEnvironment({
      id: "secret-check-env",
      title: "Secret Check Env",
      runtime: "secret-check",
      attributes: {
        role: { weight: 3, compare: "exact" },
        status: { weight: 3, compare: "exact" }
      },
      identity: { idFrom: ["role"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        submit_token: {
          description: "Submit action using host-held secret.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      guidance: { instructions: "Operate controls." },
      words: { view: "screen", node: "item" }
    });
    const rulePayload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "fluxiq.secret-check.l2",
      version: "0.1.0",
      name: "Secret Check L2",
      description: "Single-step rule for secret stripping test.",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: [
        makeTransitionRule(
          "l2.trans.submit-secret",
          "Submit token control",
          [
            whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("trigger"))),
            whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("status"), lit("ready"))),
            whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("submit_token")))
          ],
          "submit_token",
          v("ctrl", "nodeId"),
          "reversible"
        )
      ]
    };
    const pack: KnowledgePack = { ...rulePayload, digest: computeKnowledgePackDigest(rulePayload) };
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);

    let done = false;
    let hostSawSecret: unknown;
    let requestSnapshot: FluxNodeSymbolicRuntimeRequest | undefined;
    const saved: SymbolicFluxNodeTraceRecording[] = [];
    const seenGoalBindings: GoalSpec[] = [];

    const fixture = makeFixture({
      specOver: {
        runtime: "secret-check",
        start: "secret-check://start",
        goal: "Complete {label} using {apiToken}.",
        inputs: {
          type: "object",
          properties: {
            label: { type: "string" },
            apiToken: { type: "string", format: "secret" }
          },
          required: ["label", "apiToken"]
        },
        goalSpec: {
          id: "secret-check-goal",
          kind: "achieve_facts",
          facts: [
            whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("status"), lit("done")))
          ],
          // Defensively test stripping even if a secret name appears inside goalSpec.inputBindings.
          inputBindings: { apiToken: RAW_SECRET, extra: "ok" }
        },
        scope: { acts: [] }
      },
      inputs: { label: "alpha", apiToken: RAW_SECRET },
      secretValues: [RAW_SECRET],
      symbolic: {
        prepare: (request) => {
          requestSnapshot = request;
          return {
            environment: env,
            kb,
            getView: () => ({
              settled: true,
              nodes: [
                {
                  ref: "btn-1",
                  attributes: { role: "trigger", status: done ? "done" : "ready" },
                  actions: done ? [] : ["submit_token"]
                }
              ]
            }),
            dispatch: () => {
              hostSawSecret = automationStudioRunSecrets()?.["apiToken"];
              done = true;
              return { ok: true, data: { completed: true } };
            },
            verifyOffline: (recordings) => ({ ok: true, checkedSteps: recordings.length }),
            onSaveRecording: (recordings) => {
              saved.push(...recordings);
            },
            decideStep: (stepInput) => {
              seenGoalBindings.push(stepInput.goal);
              return decideNextSymbolicStep(stepInput);
            }
          };
        }
      }
    });

    const outcome = await runFluxNode(
      fixture.context,
      fixture.run,
      fixture.registered,
      RESUME_HANDLE
    );
    const events = expectValidContract(fixture.run, outcome.result);

    expect(outcome.result.status).toBe("achieved");
    expect(hostSawSecret).toBe(RAW_SECRET);
    expect(requestSnapshot?.inputs).toEqual({ label: "alpha" });
    expect(JSON.stringify(requestSnapshot)).not.toContain(RAW_SECRET);
    expect(seenGoalBindings[0]?.inputBindings).toEqual({ label: "alpha", extra: "ok" });
    expect(JSON.stringify(saved)).not.toContain(RAW_SECRET);
    expect(JSON.stringify(events)).not.toContain(RAW_SECRET);
    expect(JSON.stringify(outcome.result)).not.toContain(RAW_SECRET);
  });

  it("maps repeatPolicy overrides, pauses cleanly on KnowledgeGap, honors check_needed, and lets run option override reasoner back to llm", async () => {
    expect(deriveSymbolicRepeatGuardConfig({ mode: "off" })).toEqual({
      detectShortCycles: false,
      allowRepeatableActions: true
    });
    expect(
      deriveSymbolicRepeatGuardConfig({ mode: "strict", allowSameViewActionRepeat: false })
    ).toEqual({
      detectShortCycles: true,
      allowRepeatableActions: false
    });

    // KnowledgeGap pauses cleanly as waiting_for_person with $0.00 spend
    const scenario = createCatalogStoreABenchmark();
    const globalOnlyKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], scenario.environment);
    const worldGap = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const gapFixture = makeFixture({
      symbolic: {
        prepare: () => ({
          environment: scenario.environment,
          kb: globalOnlyKb,
          getView: () => worldGap.currentView(),
          dispatch: (req) => worldGap.execute(req.action, req.params),
          verifyOffline: () => ({ ok: true })
        })
      }
    });
    const gapOutcome = await runFluxNode(
      gapFixture.context,
      gapFixture.run,
      gapFixture.registered,
      RESUME_HANDLE
    );
    expectValidContract(gapFixture.run, gapOutcome.result);
    expect(gapOutcome.result.status).toBe("waiting_for_person");
    expect(gapOutcome.result.waitingReason).toBe("person");
    expect(gapOutcome.result.resumeHandle).toBe(RESUME_HANDLE);
    expect(gapOutcome.result.cost).toEqual({ calls: 0, tokens: 0, usd: 0 });

    // Spec with hasCheck: true waits for check_needed and sets verdict.by = "check"
    const fullKb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, catalogL2Pack], scenario.environment);
    const worldCheck = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const checkFixture = makeFixture({
      specOver: { hasCheck: true },
      symbolic: {
        prepare: () => ({
          environment: scenario.environment,
          kb: fullKb,
          getView: () => worldCheck.currentView(),
          dispatch: (req) => worldCheck.execute(req.action, req.params),
          verifyOffline: (recordings) => ({ ok: true, checkedSteps: recordings.length })
        })
      }
    });
    const answeredCheckIds = new Set<string>();
    const stopListening = checkFixture.run.listen(() => {
      for (const event of checkFixture.run.eventsAfter(0)) {
        if (event.type === "check_needed" && !answeredCheckIds.has(event.eventId)) {
          answeredCheckIds.add(event.eventId);
          queueMicrotask(() => {
            checkFixture.run.answer({ type: "check_answer", eventId: event.eventId, pass: true });
          });
        }
      }
    });
    const checkOutcome = await runFluxNode(
      checkFixture.context,
      checkFixture.run,
      checkFixture.registered,
      RESUME_HANDLE
    );
    stopListening();
    expectValidContract(checkFixture.run, checkOutcome.result);
    expect(checkOutcome.result.status).toBe("achieved");
    expect(checkOutcome.result.verdict).toEqual({ label: "confirmed", by: "check" });

    // Run-level reasoner: "llm" overrides spec.options.reasoner: "symbolic" without invoking symbolic host
    const symbolicSpy = vi.fn(() => {
      throw new Error("Symbolic host must not run when run option overrides reasoner to llm.");
    });
    const llmSentinel = new Error("llm_branch_reached");
    const llmFixture = makeFixture({
      runOptions: { reasoner: "llm" },
      symbolic: { prepare: symbolicSpy },
      llmImpl: vi.fn(async () => {
        throw llmSentinel;
      })
    });
    await expect(
      runFluxNode(llmFixture.context, llmFixture.run, llmFixture.registered, RESUME_HANDLE)
    ).rejects.toBe(llmSentinel);
    expect(symbolicSpy).not.toHaveBeenCalled();
    expect(llmFixture.generateFlowBootstrapAdaptation).toHaveBeenCalledTimes(1);
  });
});
