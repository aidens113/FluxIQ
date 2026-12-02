// @fluxiq-test-group real-sql
import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation.ts";
import { registerAutomationStudioApi } from "../handlers.ts";
import {
  AUTOMATION_STUDIO_IMPORTER_SDK_VERSION,
  AutomationStudioNodeRegistry,
  type AutomationStudioNodeDefinition
} from "../../../../framework/automation-service/nodes/index.ts";
import { validateAutomationStudioFlowBootstrapPlan, type AutomationStudioFlowBuildPlan, type AutomationStudioFlowBootstrapPlan } from "../../../../runtime/flow-authoring/bootstrap/index.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../../runtime/native-nodes/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { automationStudioAnsweringInstructionReading } from "../../../../framework/automation-service/tests/service-bootstrap/tests/instruction-reading.ts";

// Heavy service test: under full-suite load it ran past the 15 s default (t289).
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// Every case needs a project that already holds a blank instruction Flow, and
// most need a proposed bootstrap adaptation on top of it. Writing that through
// the service costs about a second on an idle machine and roughly three times
// that under full-suite load, which left the API bridge case — the one that
// also has to pay for generate, approve, apply, run, revert and reject — only
// a few hundred milliseconds of headroom inside the 15s budget. So both
// inventories are written once, snapshotted from a closed service, and each
// case runs on its own copy: a private database per test, and a test body that
// only spends time on the lifecycle it asserts on.
const SEEDING_TIMEOUT_MS = 180_000;

type SeededProposal = {
  dir: string;
  project: Awaited<ReturnType<AutomationStudioService["createProject"]>>;
  flow: Awaited<ReturnType<AutomationStudioService["createFlow"]>>;
  adaptation: Awaited<ReturnType<AutomationStudioService["createFlowBootstrapAdaptation"]>>;
};

type SeededBridge = {
  dir: string;
  project: Awaited<ReturnType<AutomationStudioService["createProject"]>>;
  flow: Awaited<ReturnType<AutomationStudioService["createFlow"]>>;
  rejectedFlow: Awaited<ReturnType<AutomationStudioService["createFlow"]>>;
  rejectedCandidate: Awaited<ReturnType<AutomationStudioService["createFlowBootstrapAdaptation"]>>;
  binding: Awaited<ReturnType<AutomationStudioService["getLlmExecutionBinding"]>>;
};

let tempRoot: string;
let dataDir: string;
const services = new Set<AutomationStudioService>();

function readyNativeRuntime() {
  const action: AutomationStudioNodeDefinition = {
    schemaVersion: "0.1",
    id: "example.action",
    version: "1.0.0",
    label: "Example action",
    description: "Execute a deterministic example action.",
    category: "action",
    source: {
      kind: "importer",
      domainId: "example",
      packageId: "example.package",
      implementationKey: "action"
    },
    availability: { kind: "domain", domainId: "example" },
    capabilities: { executable: true, codeBacked: true },
    inputs: [{ id: "in", label: "In", valueType: "any" }],
    outputs: [{ id: "success", label: "Success", valueType: "any" }],
    parameters: []
  };
  return new AutomationStudioNativeNodeRuntime().register({
    schemaVersion: "0.1",
    sdkVersion: AUTOMATION_STUDIO_IMPORTER_SDK_VERSION,
    packageId: "example.package",
    packageVersion: "1.0.0",
    domainId: "example",
    nodes: [action]
  }, {
    packageId: "example.package",
    packageVersion: "1.0.0",
    implementations: {
      action: () => ({ status: "success", route: "success", outputs: { success: true } })
    }
  });
}
function service(): AutomationStudioService {
  const value = new AutomationStudioService({ dataDir });
  services.add(value);
  return value;
}

function validPlan(): AutomationStudioFlowBootstrapPlan {
  return {
    schemaVersion: "0.1",
    router: {
      name: "Instruction router",
      rules: [],
      fallback: { kind: "subflow", targetSubflowKey: "primary" }
    },
    subflows: [{
      key: "primary",
      name: "Primary",
      role: "primary",
      nodes: [
        { key: "start", definitionId: "builtin.control.start", definitionVersion: "1.0.0" },
        { key: "end", definitionId: "builtin.control.end", definitionVersion: "1.0.0" }
      ],
      edges: [{
        key: "start_end",
        source: { nodeKey: "start", portId: "success" },
        target: { nodeKey: "end", portId: "in" }
      }]
    }]
  };
}

// Validation walks the whole builtin node registry, so it is resolved once and
// handed out as a copy: callers mutate the plan they receive.
let validatedPlanTemplate: AutomationStudioFlowBuildPlan | undefined;

function validatedPlan(): AutomationStudioFlowBuildPlan {
  if (!validatedPlanTemplate) {
    const result = validateAutomationStudioFlowBootstrapPlan({
      plan: validPlan(),
      registry: new AutomationStudioNodeRegistry(),
      resolution: { scope: { kind: "global" }, runtimeCapabilities: [], permissions: [] }
    });
    if (!result.validated) throw new Error(JSON.stringify(result.issues));
    validatedPlanTemplate = result.validated;
  }
  return structuredClone(validatedPlanTemplate);
}

describe("AutomationStudioService Flow Bootstrap adaptations", () => {
  let seedRoot: string;
  let proposalSeed: SeededProposal;
  let bridgeSeed: SeededBridge;

  beforeAll(async () => {
    seedRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-flow-bootstrap-seed-"));

    const proposalDir = path.join(seedRoot, "proposal");
    const proposalSeeding = new AutomationStudioService({ dataDir: proposalDir });
    try {
      const project = await proposalSeeding.createProject({ name: "Bootstrap lifecycle" });
      const flow = await proposalSeeding.createFlow({ projectId: project.id, flowId: "flow.bootstrap", name: "Blank instruction Flow" });
      const now = Date.now();
      await proposalSeeding.saveFlowInstruction(project.id, {
        schemaVersion: "0.1",
        instructionId: "instruction.active",
        title: "Build a deterministic Flow",
        body: "Create a primary path from Start to End.",
        scope: { kind: "flow", projectId: project.id, flowId: flow.flowId },
        priority: 100,
        status: "active",
        requirement: "required",
        tags: ["generation"],
        createdAt: now,
        updatedAt: now
      });
      const baseDependencyDigest = await proposalSeeding.getLlmExecutionDependencyDigest(project.id, flow.flowId);
      const adaptation = await proposalSeeding.createFlowBootstrapAdaptation({
        projectId: project.id,
        flowId: flow.flowId,
        baseDependencyDigest,
        sourceInstructionIds: ["instruction.active"],
        summary: "Build the requested deterministic Flow.",
        buildPlan: validatedPlan()
      });
      proposalSeed = { dir: proposalDir, project, flow, adaptation };
    } finally {
      // Closing first releases every SQLite handle, so each copy is a complete
      // database rather than a copy of a live one.
      await proposalSeeding.close();
    }

    const bridgeDir = path.join(seedRoot, "bridge");
    const bridgeSeeding = new AutomationStudioService({ dataDir: bridgeDir });
    try {
      const project = await bridgeSeeding.createProject({ name: "Bootstrap API bridge", domainId: "example" });
      const flow = await bridgeSeeding.createFlow({ projectId: project.id, flowId: "flow.bootstrap-api", name: "Blank API Flow" });
      const now = Date.now();
      await bridgeSeeding.saveFlowInstruction(project.id, {
        schemaVersion: "0.1",
        instructionId: "instruction.api",
        title: "Build a primary path",
        body: "Create a deterministic Start to End Flow.",
        scope: { kind: "flow", projectId: project.id, flowId: flow.flowId },
        priority: 100,
        status: "active",
        requirement: "required",
        createdAt: now,
        updatedAt: now
      });
      const rejectedFlow = await bridgeSeeding.createFlow({ projectId: project.id, flowId: "flow.bootstrap-reject", name: "Reject Bootstrap" });
      await bridgeSeeding.saveFlowInstruction(project.id, {
        schemaVersion: "0.1",
        instructionId: "instruction.reject",
        title: "Rejectable build",
        body: "Create a deterministic Start to End Flow.",
        scope: { kind: "flow", projectId: project.id, flowId: rejectedFlow.flowId },
        priority: 100,
        status: "active",
        requirement: "required",
        createdAt: now,
        updatedAt: now
      });
      const rejectedCandidate = await bridgeSeeding.createFlowBootstrapAdaptation({
        projectId: project.id,
        flowId: rejectedFlow.flowId,
        baseDependencyDigest: await bridgeSeeding.getLlmExecutionDependencyDigest(project.id, rejectedFlow.flowId),
        sourceInstructionIds: ["instruction.reject"],
        summary: "Reject this candidate.",
        buildPlan: validatedPlan()
      });
      // Read last, so the recorded binding describes the snapshot exactly as
      // each case receives it.
      const binding = await bridgeSeeding.getLlmExecutionBinding(project.id, flow.flowId);
      bridgeSeed = { dir: bridgeDir, project, flow, rejectedFlow, rejectedCandidate, binding };
    } finally {
      await bridgeSeeding.close();
    }
  }, SEEDING_TIMEOUT_MS);

  afterAll(async () => {
    if (seedRoot) await rm(seedRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-flow-bootstrap-"));
    dataDir = path.join(tempRoot, "data");
  });

  afterEach(async () => {
    await Promise.all([...services].map((value) => value.close()));
    services.clear();
    // A case that exceeds its budget keeps running after Vitest abandons it and
    // can reopen the SQLite handles closed above, so the removal is retried:
    // an EBUSY on project.sqlite-shm here would replace the real failure.
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  async function proposal() {
    await cp(proposalSeed.dir, dataDir, { recursive: true });
    return {
      instance: service(),
      project: proposalSeed.project,
      flow: proposalSeed.flow,
      adaptation: structuredClone(proposalSeed.adaptation)
    };
  }

  it("persists a Core-owned topology and deterministic layout through approval and apply", async () => {
    const { instance, project, flow, adaptation } = await proposal();
    expect(adaptation.status).toBe("proposed");
    await instance.reviewFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      adaptationId: adaptation.adaptationId,
      action: "approve",
      actorId: "reviewer"
    });
    const applied = await instance.reviewFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      adaptationId: adaptation.adaptationId,
      action: "apply",
      actorId: "reviewer"
    });

    expect(applied.status).toBe("applied");
    const router = await instance.getFlowRouter(project.id, flow.flowId);
    const subflows = await instance.listFlowSubflowSummaries({ projectId: project.id, flowId: flow.flowId, limit: 10, offset: 0 });
    expect(router?.routerId).toMatch(/^router\.bootstrap\./);
    expect(subflows.total).toBe(1);
    expect(router?.fallback).toEqual({ kind: "subflow", subflowId: subflows.subflows[0]!.subflowId });
    const graph = await instance.getFlow(project.id, subflows.subflows[0]!.graphFlowId!);
    expect(graph.metadata).toMatchObject({
      parentFlowId: flow.flowId,
      parentSubflowId: subflows.subflows[0]!.subflowId,
      subflowGraph: true,
      bootstrapAdaptationId: adaptation.adaptationId
    });
    expect(graph.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^node\.bootstrap\./),
      expect.stringMatching(/^node\.bootstrap\./)
    ]));
    expect(new Set(graph.nodes.map((node) => `${node.position?.x}:${node.position?.y}`)).size).toBe(2);

    await instance.close();
    services.delete(instance);
    const reloaded = service();
    await expect(reloaded.getFlowBootstrapAdaptation(project.id, flow.flowId, adaptation.adaptationId))
      .resolves.toMatchObject({ status: "applied", kind: "flow_bootstrap" });
    await expect(reloaded.listFlowAdaptationSummaries({ projectId: project.id, limit: 10, offset: 0 }))
      .resolves.toMatchObject({ total: 1, adaptations: [{ adaptationId: adaptation.adaptationId, status: "applied" }] });
  });

  it("merges bootstrap and ordinary adaptations without duplicate Inbox persistence", async () => {
    const { instance, project, flow, adaptation } = await proposal();
    const now = Date.now();
    await instance.saveFlowAdaptation({
      schemaVersion: "0.1",
      adaptationId: "adaptation.ordinary",
      flowId: flow.flowId,
      projectId: project.id,
      trigger: "Ordinary runtime adaptation",
      diagnosis: "Preserve the standard adaptation path.",
      patch: [{ kind: "edit_expectation", targetId: "expectation.ordinary", summary: "Tighten expected state." }],
      status: "validated",
      author: "runtime",
      riskLevel: "low",
      createdAt: now,
      updatedAt: now
    });

    const page = await instance.listFlowAdaptationSummaries({ projectId: project.id, flowId: flow.flowId, limit: 10, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.adaptations.filter((item) => item.adaptationId === adaptation.adaptationId)).toHaveLength(1);
    expect(page.adaptations).toEqual(expect.arrayContaining([
      expect.objectContaining({ adaptationId: adaptation.adaptationId, status: "proposed" }),
      expect.objectContaining({ adaptationId: "adaptation.ordinary", status: "validated", trigger: "Ordinary runtime adaptation" })
    ]));
    await expect(instance.getFlowAdaptation(project.id, flow.flowId, "adaptation.ordinary"))
      .resolves.toMatchObject({ adaptationId: "adaptation.ordinary", status: "validated", author: "runtime" });
  });
  it("rejects stale application without mutating topology", async () => {
    const { instance, project, flow, adaptation } = await proposal();
    await instance.reviewFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, adaptationId: adaptation.adaptationId, action: "approve" });
    const current = await instance.getFlow(project.id, flow.flowId);
    await instance.saveFlow({ projectId: project.id, flow: { ...current, description: "Concurrent edit" } });

    await expect(instance.reviewFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      adaptationId: adaptation.adaptationId,
      action: "apply"
    })).rejects.toThrow(/FLOW_BOOTSTRAP_STALE/);
    await expect(instance.getFlowRouter(project.id, flow.flowId)).resolves.toBeNull();
    await expect(instance.listFlowSubflowSummaries({ projectId: project.id, flowId: flow.flowId, limit: 10, offset: 0 }))
      .resolves.toMatchObject({ total: 0 });
  });

  it("revalidates and rejects an invalid plan at proposal time", async () => {
    const instance = service();
    const project = await instance.createProject({ name: "Invalid Bootstrap" });
    const flow = await instance.createFlow({ projectId: project.id, flowId: "flow.invalid-bootstrap", name: "Blank" });
    const buildPlan = structuredClone(validatedPlan());
    buildPlan.plan.subflows[0]!.nodes[0]!.definitionId = "builtin.missing";
    await expect(instance.createFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      baseDependencyDigest: await instance.getLlmExecutionDependencyDigest(project.id, flow.flowId),
      sourceInstructionIds: [],
      summary: "Invalid",
      buildPlan
    })).rejects.toThrow(/definition_unavailable/);
  });

  it("rolls back owned graph and Subflow creation when Router persistence fails", async () => {
    const { instance, project, flow, adaptation } = await proposal();
    await instance.reviewFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, adaptationId: adaptation.adaptationId, action: "approve" });
    const saveRouter = instance.saveFlowRouter.bind(instance);
    const spy = vi.spyOn(instance, "saveFlowRouter").mockRejectedValueOnce(new Error("injected router failure"));

    await expect(instance.reviewFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      adaptationId: adaptation.adaptationId,
      action: "apply"
    })).rejects.toThrow("injected router failure");
    spy.mockRestore();
    void saveRouter;
    await expect(instance.getFlowRouter(project.id, flow.flowId)).resolves.toBeNull();
    await expect(instance.listFlowSubflowSummaries({ projectId: project.id, flowId: flow.flowId, limit: 10, offset: 0 }))
      .resolves.toMatchObject({ total: 0 });
    await expect(instance.getFlow(project.id, adaptation.topology.subflows[0]!.graphFlow.flowId)).rejects.toThrow(/Unknown Automation Studio Flow/);
  });

  it("reverts only the exact applied topology and restores a blank parent", async () => {
    const { instance, project, flow, adaptation } = await proposal();
    await instance.reviewFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, adaptationId: adaptation.adaptationId, action: "approve" });
    await instance.reviewFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, adaptationId: adaptation.adaptationId, action: "apply" });
    const reverted = await instance.reviewFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      adaptationId: adaptation.adaptationId,
      action: "revert",
      actorId: "reviewer"
    });

    expect(reverted.status).toBe("reverted");
    await expect(instance.getFlowRouter(project.id, flow.flowId)).resolves.toBeNull();
    await expect(instance.listFlowSubflowSummaries({ projectId: project.id, flowId: flow.flowId, limit: 10, offset: 0 }))
      .resolves.toMatchObject({ total: 0 });
    const parent = await instance.getFlow(project.id, flow.flowId);
    expect(parent.nodes).toEqual([]);
    expect(parent.edges).toEqual([]);
    expect(parent.metadata?.bootstrapAdaptationId).toBeUndefined();
  });

  it("compensates back to the applied topology when revert persistence fails", async () => {
    const { instance, project, flow, adaptation } = await proposal();
    await instance.reviewFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, adaptationId: adaptation.adaptationId, action: "approve" });
    await instance.reviewFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, adaptationId: adaptation.adaptationId, action: "apply" });
    const spy = vi.spyOn(instance, "saveFlow").mockRejectedValueOnce(new Error("injected parent restore failure"));

    await expect(instance.reviewFlowBootstrapAdaptation({
      projectId: project.id,
      flowId: flow.flowId,
      adaptationId: adaptation.adaptationId,
      action: "revert"
    })).rejects.toThrow("injected parent restore failure");
    spy.mockRestore();
    await expect(instance.getFlowRouter(project.id, flow.flowId)).resolves.toMatchObject({
      metadata: { bootstrapAdaptationId: adaptation.adaptationId }
    });
    await expect(instance.listFlowSubflowSummaries({ projectId: project.id, flowId: flow.flowId, limit: 10, offset: 0 }))
      .resolves.toMatchObject({ total: 1 });
    await expect(instance.getFlowBootstrapAdaptation(project.id, flow.flowId, adaptation.adaptationId))
      .resolves.toMatchObject({ status: "applied" });
  });
  it("exposes canonical settings revision with the execution digest", async () => {
    const instance = service();
    const project = await instance.createProject({ name: "Execution binding" });
    const flow = await instance.createFlow({ projectId: project.id, flowId: "flow.binding", name: "Binding" });
    const before = await instance.getLlmExecutionBinding(project.id, flow.flowId);
    const current = await instance.getFlow(project.id, flow.flowId);
    await instance.saveFlow({
      projectId: project.id,
      flow: { ...current, metadata: { ...(current.metadata ?? {}), llmModel: "new-model" } }
    });
    const after = await instance.getLlmExecutionBinding(project.id, flow.flowId);
    expect(after.settingsRevision).toBeGreaterThan(before.settingsRevision);
    expect(after.executionDigest).not.toBe(before.executionDigest);
  });
});
