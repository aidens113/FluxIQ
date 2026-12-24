import { describe, expect, it, vi } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  authorizeSymbolicAction,
  createSymbolicActScope,
  createSymbolicRepeatGuard
} from "../../adapter/index.ts";
import type { SymbolicFluxNodeTraceRecording } from "../../adapter/index.ts";
import {
  AUTH_PORTAL_RAW_SECRET_SEED,
  AUTH_PORTAL_VALID_PASSCODE,
  SyntheticWorld,
  createAuthDetourPortalBenchmark
} from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { computeViewStateDiff } from "../../working-memory/index.ts";
import {
  buildKnowledgeGapTeacherRequest,
  buildSafeProbeKey,
  diagnoseKnowledgeGap,
  findActionInRecordings,
  resolveKnowledgeGap,
  selectSafeProbeCandidate
} from "../index.ts";
import type { KnowledgeGapTeacherPort, KnowledgeGapTeacherRequest } from "../index.ts";
import {
  buildMinimalProofTree,
  buildScreenGoal,
  createProbeTestEnvironment,
  ingestWithGrounding
} from "./probe-fixture.ts";

describe("knowledge-gap resolution paths", () => {
  it("Path 1: recovers from offline recordings first ($0.00, 0 probes, 0 teacher calls) by stateSignature and exposed node attributes", async () => {
    const benchmark = createAuthDetourPortalBenchmark();
    const world = new SyntheticWorld(benchmark.environment, benchmark.worldSpec);
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], benchmark.environment);

    const lobbyView = world.currentView();
    const lobbyWm = ingestWithGrounding(benchmark.environment, lobbyView, 0);
    const ledgerNode = [...lobbyWm.nodes.values()].find(
      (node) => node.attributes.label === "Treasury Audit Ledger"
    );
    expect(ledgerNode).toBeDefined();

    const stepResult = world.execute("activate", { target: "p-restricted-ledger" });
    expect(stepResult.ok).toBe(true);
    const afterView = world.currentView();
    const afterWm = ingestWithGrounding(benchmark.environment, afterView, 1);
    const cleanDiff = computeViewStateDiff(lobbyWm, afterWm, undefined, {
      actionId: "activate",
      targetNodeId: ledgerNode!.nodeId,
      recordedAtMs: 1000
    });

    const failedRecording: SymbolicFluxNodeTraceRecording = {
      stepIndex: 0,
      beforeView: lobbyView,
      afterView: lobbyView,
      beforeStateSignature: lobbyWm.stateSignature,
      afterStateSignature: lobbyWm.stateSignature,
      diff: { nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [] },
      action: {
        action: "activate",
        targetNodeId: ledgerNode!.nodeId,
        targetNodeAttributes: ledgerNode!.attributes,
        params: {},
        safety: "reversible",
        actionKey: `activate::${ledgerNode!.nodeId}::{}`
      },
      dispatchResult: { ok: false, error: "transient failure" },
      proofTree: buildMinimalProofTree(lobbyWm.snapshotId, 0, []),
      recordedAtMs: 2000
    };

    const cleanRecording: SymbolicFluxNodeTraceRecording = {
      stepIndex: 0,
      beforeView: lobbyView,
      afterView,
      beforeStateSignature: lobbyWm.stateSignature,
      afterStateSignature: afterWm.stateSignature,
      diff: cleanDiff,
      action: {
        action: "activate",
        targetNodeId: ledgerNode!.nodeId,
        targetNodeAttributes: ledgerNode!.attributes,
        params: {},
        safety: "reversible",
        actionKey: `activate::${ledgerNode!.nodeId}::{}`
      },
      dispatchResult: { ok: true },
      proofTree: buildMinimalProofTree(lobbyWm.snapshotId, 0, []),
      recordedAtMs: 1500
    };

    const goal = buildScreenGoal("goal-open-ledger", "restricted_dossier");
    const inferenceState = runStratifiedInference({ kb, workingMemory: lobbyWm });
    const gap = diagnoseKnowledgeGap({
      goal,
      workingMemory: lobbyWm,
      inferenceState,
      environment: benchmark.environment
    });

    const teacherSpy = vi.fn<KnowledgeGapTeacherPort["proposeResolution"]>();
    const resolution = await resolveKnowledgeGap({
      gap,
      environment: benchmark.environment,
      workingMemory: lobbyWm,
      inferenceState,
      goal,
      recordings: [failedRecording, cleanRecording],
      teacherOnGap: "auto",
      teacherPort: { proposeResolution: teacherSpy }
    });

    expect(resolution.status).toBe("resolved");
    if (resolution.status !== "resolved" || resolution.source !== "offline_recording") {
      throw new Error("Expected offline_recording resolution");
    }
    expect(resolution.matchKind).toBe("state_signature");
    expect(resolution.action).toBe("activate");
    expect(resolution.targetNodeId).toBe(ledgerNode!.nodeId);
    expect(teacherSpy).not.toHaveBeenCalled();

    const shiftedView: EnvironmentView = {
      ...lobbyView,
      context: { ...lobbyView.context, notice: "Scheduled maintenance tonight" },
      nodes: [
        ...lobbyView.nodes,
        { ref: "p-extra-notice", attributes: { role: "banner", label: "Maintenance Notice" } }
      ]
    };
    const shiftedWm = ingestWithGrounding(benchmark.environment, shiftedView, 0);
    expect(shiftedWm.stateSignature).not.toBe(lobbyWm.stateSignature);

    const attrMatch = findActionInRecordings({
      gap,
      workingMemory: shiftedWm,
      recordings: [cleanRecording],
      environment: benchmark.environment
    });
    expect(attrMatch?.matchKind).toBe("node_attributes");
    expect(attrMatch?.action).toBe("activate");
    expect(attrMatch?.targetNodeId).toBe(ledgerNode!.nodeId);
  });

  it("Path 2: fail-closed safe prober refuses unannotated, lasting, consequences-declared, dynamic lastingAct, and missing-param actions", () => {
    const env = createProbeTestEnvironment();
    const unsafeView: EnvironmentView = {
      settled: true,
      context: { screen: "danger_screen" },
      nodes: [
        { ref: "r-unannotated", attributes: { role: "control", label: "Submit" }, actions: ["unannotated_activate"] },
        { ref: "r-lasting", attributes: { role: "control", label: "Pay Now" }, actions: ["commit_charge"] },
        { ref: "r-consequences", attributes: { role: "control", label: "Press With Consequences" }, actions: ["declared_consequences_press"] },
        { ref: "r-dynamic-lasting", attributes: { role: "control", label: "Purge Archive", dangerFlag: true }, actions: ["inspect_node", "peek_drawer"] },
        { ref: "r-needs-text", attributes: { role: "field", label: "Comment Field" }, actions: ["enter_note"] }
      ]
    };

    const wm = ingestWithGrounding(env, unsafeView, 0);
    const probe = selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set<string>()
    });
    expect(probe).toBeUndefined();
  });

  it("Path 3: selects explorable non-lasting safe probes (preferring read-only data probes) and escalates once exhausted", async () => {
    const env = createProbeTestEnvironment();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "catalog_item" },
      nodes: [
        {
          ref: "r-item-1",
          attributes: { role: "item", label: "Storage Unit", status: "available" },
          actions: ["peek_drawer", "inspect_node", "commit_charge"]
        }
      ]
    };
    const wm = ingestWithGrounding(env, view, 1);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const goal = buildScreenGoal("goal-inspect", "details_loaded");
    const gap = diagnoseKnowledgeGap({ goal, workingMemory: wm, inferenceState, environment: env });

    const triedProbeKeys = new Set<string>();
    const teacherSpy = vi.fn<KnowledgeGapTeacherPort["proposeResolution"]>();

    const first = await resolveKnowledgeGap({
      gap,
      environment: env,
      workingMemory: wm,
      inferenceState,
      goal,
      triedProbeKeys,
      teacherOnGap: "auto",
      teacherPort: { proposeResolution: teacherSpy }
    });
    expect(first.status).toBe("resolved");
    if (first.status !== "resolved" || first.source !== "safe_probe") {
      throw new Error("Expected first safe_probe resolution");
    }
    expect(first.action).toBe("inspect_node");
    expect(first.safety).toBe("read_only");
    expect(first.probeKey).toBe(buildSafeProbeKey(wm.stateSignature, "inspect_node", first.targetNodeId, {}));
    expect(teacherSpy).not.toHaveBeenCalled();

    triedProbeKeys.add(first.probeKey);
    const second = await resolveKnowledgeGap({
      gap,
      environment: env,
      workingMemory: wm,
      inferenceState,
      goal,
      triedProbeKeys,
      teacherOnGap: "auto",
      teacherPort: { proposeResolution: teacherSpy }
    });
    expect(second.status).toBe("resolved");
    if (second.status !== "resolved" || second.source !== "safe_probe") {
      throw new Error("Expected second safe_probe resolution");
    }
    expect(second.action).toBe("peek_drawer");
    expect(second.safety).toBe("reversible");
    expect(teacherSpy).not.toHaveBeenCalled();

    triedProbeKeys.add(second.probeKey);
    teacherSpy.mockResolvedValueOnce({ status: "declined", reason: "No further action needed" });
    const third = await resolveKnowledgeGap({
      gap,
      environment: env,
      workingMemory: wm,
      inferenceState,
      goal,
      triedProbeKeys,
      teacherOnGap: "auto",
      teacherPort: { proposeResolution: teacherSpy }
    });
    expect(teacherSpy).toHaveBeenCalledTimes(1);
    expect(third.status).toBe("waiting_for_person");
  });

  it("Path 4: scripted teacher resolves unexpected auth detour with strict ref/secret/internalTag stripping and guard compatibility", async () => {
    const benchmark = createAuthDetourPortalBenchmark();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], benchmark.environment);

    const lobbyWm = ingestWithGrounding(benchmark.environment, benchmark.worldSpec.screens.portal_lobby!, 0);
    // Ingest raw unstripped auth_verification view (contains AUTH_PORTAL_RAW_SECRET_SEED + internalTag + raw refs).
    const detourWm = ingestWithGrounding(benchmark.environment, benchmark.worldSpec.screens.auth_verification!, 1);
    const unexpectedDiff = computeViewStateDiff(lobbyWm, detourWm, undefined, {
      actionId: "activate",
      recordedAtMs: 1000
    });

    const goal = buildScreenGoal("goal-open-restricted-ledger", "restricted_dossier");
    const inferenceState = runStratifiedInference({ kb, workingMemory: detourWm });
    const proofTree = buildMinimalProofTree(detourWm.snapshotId, 1, [
      {
        ruleId: "rule-open-dossier",
        ruleKind: "transition",
        layer: "l2_environment",
        evidenceGrade: "validated",
        reason: "precondition_false",
        detail: "Detoured to auth_verification screen."
      }
    ]);
    const gap = diagnoseKnowledgeGap({
      goal,
      workingMemory: detourWm,
      inferenceState,
      proofTree,
      unexpectedDiff,
      environment: benchmark.environment
    });
    expect(gap.kind).toBe("unexpected_transition");

    let capturedRequest: KnowledgeGapTeacherRequest | undefined;
    const scriptedTeacher: KnowledgeGapTeacherPort = {
      proposeResolution: (request) => {
        capturedRequest = request;
        const passcodeNode = request.nodes.find((node) => node.attributes.role === "credential_field");
        if (passcodeNode === undefined) {
          return { status: "declined", reason: "No credential field visible." };
        }
        return {
          status: "proposed",
          action: "enter_text",
          targetNodeId: passcodeNode.nodeId,
          params: { text: AUTH_PORTAL_VALID_PASSCODE },
          rationale: "Enter operator passcode to clear verification gate."
        };
      }
    };

    const resolution = await resolveKnowledgeGap({
      gap,
      environment: benchmark.environment,
      workingMemory: detourWm,
      inferenceState,
      goal,
      teacherOnGap: "auto",
      teacherPort: scriptedTeacher,
      proofTree
    });

    expect(resolution.status).toBe("resolved");
    if (resolution.status !== "resolved" || resolution.source !== "teacher") {
      throw new Error("Expected teacher resolution");
    }

    const serialized = JSON.stringify(capturedRequest);
    expect(serialized).not.toContain("p-passcode-field");
    expect(serialized).not.toContain("p-verify-control");
    expect(serialized).not.toContain("p-auth-banner");
    expect(serialized).not.toContain("p-cancel-control");
    expect(serialized).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);
    expect(serialized).not.toContain("internalTag");
    expect(serialized).not.toContain("gate-passcode");
    expect(capturedRequest?.contrastiveRunnerUps[0]?.ruleId).toBe("rule-open-dossier");

    const repeatVerdict = createSymbolicRepeatGuard().check({
      environment: benchmark.environment,
      action: resolution.action,
      ...(resolution.targetNodeId !== undefined ? { targetNodeId: resolution.targetNodeId } : {}),
      params: resolution.params,
      stateSignature: detourWm.stateSignature
    });
    expect(repeatVerdict.allowed).toBe(true);

    const targetNode = resolution.targetNodeId !== undefined ? detourWm.nodes.get(resolution.targetNodeId) : undefined;
    const permission = await authorizeSymbolicAction({
      environment: benchmark.environment,
      action: resolution.action,
      ...(targetNode !== undefined ? { targetNode } : {}),
      ...(resolution.targetNodeId !== undefined ? { targetNodeId: resolution.targetNodeId } : {}),
      params: resolution.params,
      safety: resolution.safety,
      actScope: createSymbolicActScope()
    });
    expect(permission.allowed).toBe(true);

    const invalidCases: readonly { readonly name: string; readonly port: KnowledgeGapTeacherPort }[] = [
      {
        name: "undeclared action",
        port: {
          proposeResolution: () => ({
            status: "proposed",
            action: "invented_action",
            ...(resolution.targetNodeId !== undefined ? { targetNodeId: resolution.targetNodeId } : {})
          })
        }
      },
      {
        name: "raw client ref instead of Core nodeId",
        port: { proposeResolution: () => ({ status: "proposed", action: "activate", targetNodeId: "p-verify-control" }) }
      },
      {
        name: "action not offered on target node",
        port: {
          proposeResolution: (req) => {
            const credNode = req.nodes.find((n) => n.attributes.role === "credential_field");
            return {
              status: "proposed",
              action: "activate",
              ...(credNode !== undefined ? { targetNodeId: credNode.nodeId } : {})
            };
          }
        }
      },
      {
        name: "missing required schema parameter",
        port: {
          proposeResolution: (req) => {
            const credNode = req.nodes.find((n) => n.attributes.role === "credential_field");
            return {
              status: "proposed",
              action: "enter_text",
              ...(credNode !== undefined ? { targetNodeId: credNode.nodeId } : {}),
              params: {}
            };
          }
        }
      }
    ];

    for (const invalidCase of invalidCases) {
      const rejected = await resolveKnowledgeGap({
        gap,
        environment: benchmark.environment,
        workingMemory: detourWm,
        inferenceState,
        goal,
        teacherOnGap: "auto",
        teacherPort: invalidCase.port,
        proofTree
      });
      expect(rejected.status, invalidCase.name).toBe("waiting_for_person");
      if (rejected.status === "waiting_for_person") {
        expect(rejected.teacherAttempted, invalidCase.name).toBe(true);
        expect(rejected.invalidProposalReason, invalidCase.name).toBeTruthy();
      }
    }

    const directRequest = buildKnowledgeGapTeacherRequest({
      environment: benchmark.environment,
      workingMemory: detourWm,
      goal,
      gap,
      proofTree
    });
    expect(directRequest.nodes.every((node) => !Object.hasOwn(node, "ref"))).toBe(true);
  });

  it("Path 5: pauses cleanly as waiting_for_person when teacherOnGap is off without invoking teacherPort", async () => {
    const benchmark = createAuthDetourPortalBenchmark();
    const world = new SyntheticWorld(benchmark.environment, benchmark.worldSpec);
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], benchmark.environment);

    world.execute("activate", { target: "p-restricted-ledger" });
    const detourWm = ingestWithGrounding(benchmark.environment, world.currentView(), 1);
    const inferenceState = runStratifiedInference({ kb, workingMemory: detourWm });
    const goal = buildScreenGoal("goal-open-restricted-ledger", "restricted_dossier");
    const gap = diagnoseKnowledgeGap({ goal, workingMemory: detourWm, inferenceState, environment: benchmark.environment });

    const teacherSpy = vi.fn<KnowledgeGapTeacherPort["proposeResolution"]>();
    const resolution = await resolveKnowledgeGap({
      gap,
      environment: benchmark.environment,
      workingMemory: detourWm,
      inferenceState,
      goal,
      teacherOnGap: "off",
      teacherPort: { proposeResolution: teacherSpy }
    });

    expect(teacherSpy).not.toHaveBeenCalled();
    expect(resolution.status).toBe("waiting_for_person");
    if (resolution.status !== "waiting_for_person") {
      throw new Error("Expected waiting_for_person resolution");
    }
    expect(resolution.teacherAttempted).toBe(false);
    expect(resolution.question.gapId).toBe(gap.id);
    expect(resolution.question.reasonForPause).toContain('teacherOnGap: "off"');
    expect(resolution.question.options.length).toBeGreaterThan(0);

    const serializedQuestion = JSON.stringify(resolution.question);
    expect(serializedQuestion).not.toContain(AUTH_PORTAL_RAW_SECRET_SEED);
    expect(serializedQuestion).not.toContain("p-passcode-field");
    expect(serializedQuestion).not.toContain("p-verify-control");
  });

  it("marks teacher-proposed lasting actions as safety=lasting so authorizeSymbolicAction enforces permission", async () => {
    const env = createProbeTestEnvironment();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const view: EnvironmentView = {
      settled: true,
      context: { screen: "payment_review" },
      nodes: [{ ref: "r-pay", attributes: { role: "control", label: "Finalize Order" }, actions: ["commit_charge"] }]
    };
    const wm = ingestWithGrounding(env, view, 0);
    const inferenceState = runStratifiedInference({ kb, workingMemory: wm });
    const goal = buildScreenGoal("goal-pay", "order_confirmed");
    const gap = diagnoseKnowledgeGap({ goal, workingMemory: wm, inferenceState, environment: env });
    const payNode = [...wm.nodes.values()][0]!;

    const resolution = await resolveKnowledgeGap({
      gap,
      environment: env,
      workingMemory: wm,
      inferenceState,
      goal,
      teacherOnGap: "auto",
      teacherPort: {
        proposeResolution: () => ({ status: "proposed", action: "commit_charge", targetNodeId: payNode.nodeId })
      }
    });
    expect(resolution.status).toBe("resolved");
    if (resolution.status !== "resolved" || resolution.source !== "teacher") {
      throw new Error("Expected teacher resolution");
    }
    expect(resolution.safety).toBe("lasting");

    const authResult = await authorizeSymbolicAction({
      environment: env,
      action: resolution.action,
      targetNode: payNode,
      targetNodeId: payNode.nodeId,
      params: resolution.params,
      safety: resolution.safety,
      actScope: createSymbolicActScope()
    });
    expect(authResult.allowed).toBe(false);
    if (!authResult.allowed) {
      expect(authResult.status).toBe("waiting_for_person");
      expect(authResult.endingCode).toBe("permission_refused");
    }
  });

  it("blocks an exploratory action when standardized model facts classify it as high-stakes", () => {
    const env = createProbeTestEnvironment();
    const payload = {
      schemaVersion: FLUXIQ_GLOBAL_MODEL_V0.schemaVersion,
      id: "fluxiq.test.action-risk",
      version: "1.0.0",
      name: "Action risk test model",
      layer: "l1_global" as const,
      license: "Apache-2.0",
      facts: [
        ...FLUXIQ_GLOBAL_MODEL_V0.facts,
        {
          id: "test.action-alias.inspect-node",
          predicate: "action_alias",
          args: [{ kind: "literal" as const, value: "inspect_node" }, { kind: "literal" as const, value: "inspect" }],
          layer: "l1_global" as const,
          evidenceGrade: "promoted" as const,
          source: "test"
        },
        {
          id: "test.action-risk.inspect",
          predicate: "action_risk",
          args: [
            { kind: "literal" as const, value: "inspect" },
            { kind: "literal" as const, value: "high_stakes" },
            { kind: "literal" as const, value: false },
            { kind: "literal" as const, value: true }
          ],
          layer: "l1_global" as const,
          evidenceGrade: "promoted" as const,
          source: "test"
        }
      ],
      lexicon: FLUXIQ_GLOBAL_MODEL_V0.lexicon,
      rules: FLUXIQ_GLOBAL_MODEL_V0.rules
    };
    const kb = compileKnowledgeBase([{ ...payload, digest: computeKnowledgePackDigest(payload) }], env);
    const wm = ingestWithGrounding(env, {
      settled: true,
      context: { screen: "review" },
      nodes: [{ ref: "r-inspect", attributes: { role: "control", label: "Inspect" }, actions: ["inspect_node"] }]
    }, 0);

    expect(selectSafeProbeCandidate({
      environment: env,
      workingMemory: wm,
      triedProbeKeys: new Set<string>(),
      knowledgeBase: kb
    })).toBeUndefined();
  });
});
