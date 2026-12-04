// @fluxiq-test-group real-sql
// Covers handlers/runs.ts. Starts with export-flow-run-audit, which Runtime
// Debug's Export Audit button calls and reads back as `payload.audit`.
// The run the audit is exported for is a FluxNode run (`../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts`):
// nothing else starts one.

import { afterEach, describe, expect, it, vi } from "vitest";

import { GlobalProgramApiRegistry } from "../../../../_shared/api.ts";

import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../api-contracts/automation.ts";
import type { AutomationStudioService } from "../../../../../framework/automation-service/index.ts";
import { AutomationStudioFlowBootstrapCreationSpendStore, AutomationStudioFlowPaths, AutomationStudioProjectPaths, type AutomationStudioProjectStore } from "../../../../../framework/automation-service/service/index.ts";
import { fluxNodeHarness } from "../../../../../framework/automation-service/service/fluxnode/tests/harness/fluxnode-harness.ts";
import { cacheActor } from "./test-actor.ts";
import { registerAutomationStudioApi } from "../index.ts";

// Heavy service test: under full-suite load it ran past the 15 s default (t289).
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe("Automation Studio run audit export API", () => {
  it("registers export-flow-run-audit under programs.read", () => {
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, {} as AutomationStudioService);
    expect(registry.endpoints()).toContainEqual(expect.objectContaining({
      programId: "automation-studio",
      endpoint: AUTOMATION_STUDIO_ENDPOINTS.exportFlowRunAudit,
      permission: "programs.read",
      classification: "read"
    }));
  });

  it("forwards projectId and runId to the service and answers { audit }", async () => {
    const audit = { schemaVersion: "0.1", runId: "run.one", projectId: "project.one" };
    const exportFlowRunAudit = vi.fn().mockResolvedValue(audit);
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, { exportFlowRunAudit } as unknown as AutomationStudioService);

    const response = await registry.call({
      programId: "automation-studio",
      endpoint: AUTOMATION_STUDIO_ENDPOINTS.exportFlowRunAudit,
      scope: {},
      actor: { ...cacheActor("user.reader"), permissions: ["programs.read"] },
      payload: { projectId: "project.one", runId: "run.one" }
    });

    expect(response).toEqual({ ok: true, payload: { audit } });
    expect(exportFlowRunAudit).toHaveBeenCalledTimes(1);
    expect(exportFlowRunAudit).toHaveBeenCalledWith("project.one", "run.one");
  });

  it("refuses an actor without programs.read before the service is called", async () => {
    const exportFlowRunAudit = vi.fn().mockResolvedValue({});
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, { exportFlowRunAudit } as unknown as AutomationStudioService);

    const response = await registry.call({
      programId: "automation-studio",
      endpoint: AUTOMATION_STUDIO_ENDPOINTS.exportFlowRunAudit,
      scope: {},
      actor: { ...cacheActor("user.writer"), permissions: ["programs.write", "flows.write"] },
      payload: { projectId: "project.one", runId: "run.one" }
    });

    expect(response).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(exportFlowRunAudit).not.toHaveBeenCalled();
  });

  it("exports a real run's audit and answers { audit: null } for an unknown run", async () => {
    const h = await fluxNodeHarness(cleanups);
    const { result } = await h.learned();
    expect(result.status).toBe("achieved");
    const projectId = result.projectId!;
    const [session] = await h.sessionsOf(projectId);
    const runId = session!.runId;
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, h.service);
    const actor = { ...cacheActor("user.reader"), permissions: ["programs.read" as const] };

    const exported = await registry.call({
      programId: "automation-studio",
      endpoint: AUTOMATION_STUDIO_ENDPOINTS.exportFlowRunAudit,
      scope: {},
      actor,
      payload: { projectId, runId }
    });
    expect(exported.ok).toBe(true);
    expect(exported.payload).toMatchObject({
      audit: {
        schemaVersion: "0.1",
        projectId,
        runId,
        manifest: { adaptationCount: 0 },
        integrity: { algorithm: "sha256", runDetailHash: expect.stringMatching(/^[a-f0-9]{64}$/) },
        runDetail: { summary: { runId } },
        retention: { rawPromptsRetained: false, compactContextRetained: true, sensitiveValuesRedacted: true }
      }
    });

    const unknown = await registry.call({
      programId: "automation-studio",
      endpoint: AUTOMATION_STUDIO_ENDPOINTS.exportFlowRunAudit,
      scope: {},
      actor,
      payload: { projectId, runId: "run.missing" }
    });
    expect(unknown).toEqual({ ok: true, payload: { audit: null } });
  });
});

describe("list-flow-runs durableBehaviorChanged", () => {
  it("answers a boolean on every run, false for a summary saved before the field existed", async () => {
    const summaries = [
      { runId: "run.changed", flowId: "flow.one", durableBehaviorChanged: true },
      { runId: "run.unchanged", flowId: "flow.one", durableBehaviorChanged: false },
      { runId: "run.older", flowId: "flow.one" }
    ];
    const listFlowRunSummaries = vi.fn(async () => ({ runs: summaries, total: 3, limit: 25, offset: 0 }));
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, { listFlowRunSummaries } as unknown as AutomationStudioService);

    const response = await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listFlowRuns, scope: {}, actor: cacheActor("user.runs"), payload: { projectId: "project.one", flowId: "flow.one" } });

    const expected = [
      { runId: "run.changed", flowId: "flow.one", durableBehaviorChanged: true },
      { runId: "run.unchanged", flowId: "flow.one", durableBehaviorChanged: false },
      { runId: "run.older", flowId: "flow.one", durableBehaviorChanged: false }
    ];
    expect(response).toEqual({ ok: true, payload: { runs: expected, page: { runs: expected, total: 3, limit: 25, offset: 0 } } });
    expect(listFlowRunSummaries).toHaveBeenCalledWith({ projectId: "project.one", flowId: "flow.one", limit: undefined, offset: undefined });
  });
});

describe("list-flow-runs onePerFlow", () => {
  it("B-12: asks the service for one run of each Flow only when the request says true", async () => {
    const listFlowRunSummaries = vi.fn(async () => ({ runs: [{ runId: "run.newest", flowId: "flow.one" }], total: 1, limit: 100, offset: 0 }));
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, { listFlowRunSummaries } as unknown as AutomationStudioService);
    const call = async (payload: Record<string, unknown>) => await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listFlowRuns, scope: {}, actor: cacheActor("user.runs"), payload });

    const response = await call({ projectId: "project.one", onePerFlow: true, sort: "updated", direction: "desc", limit: 100, offset: 0 });
    expect(response).toMatchObject({ ok: true, payload: { runs: [{ runId: "run.newest" }], page: { total: 1 } } });
    expect(listFlowRunSummaries).toHaveBeenLastCalledWith({ projectId: "project.one", onePerFlow: true, sort: "updated", direction: "desc", limit: 100, offset: 0 });

    await call({ projectId: "project.one", onePerFlow: "yes" });
    expect(listFlowRunSummaries).toHaveBeenLastCalledWith({ projectId: "project.one", limit: undefined, offset: undefined });
  });
});

// t728: a Flow's spend, as its Lab-scoped Flow purse recorded it, read-only.
describe("get-flow-spend", () => {
  function memoryStore(): AutomationStudioFlowBootstrapCreationSpendStore {
    const projectPaths = new AutomationStudioProjectPaths(undefined);
    return new AutomationStudioFlowBootstrapCreationSpendStore(projectPaths, new AutomationStudioFlowPaths(projectPaths), { ensureProjectStructure: async () => undefined } as unknown as AutomationStudioProjectStore);
  }
  function readerOf(creationSpends: AutomationStudioFlowBootstrapCreationSpendStore) {
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, { creationSpends } as unknown as AutomationStudioService);
    return (flowId: string) => registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getFlowSpend, scope: {}, actor: cacheActor("user.reader"), payload: { projectId: "project.one", flowId } });
  }

  it("answers null for a Flow with no record, and the itemised record for one with", async () => {
    const creationSpends = memoryStore();
    const read = readerOf(creationSpends);
    expect(await read("flow.one")).toEqual({ ok: true, payload: { spend: null } });
    await creationSpends.add("project.one", "flow.one", 0.002, { phase: "chat", calls: 1 });
    await creationSpends.add("project.one", "flow.one", 0.01, { phase: "judge", calls: 1, inputTokens: 12_000 });
    await creationSpends.add("project.one", "flow.one", 0.003, { phase: "build", calls: 1, role: "builder", inputTokens: 9_000 });
    const answered = await read("flow.one");
    expect(answered).toMatchObject({
      ok: true,
      payload: {
        spend: {
          projectId: "project.one",
          flowId: "flow.one",
          spentUsd: 0.015,
          builds: 1,
          calls: 3,
          largestInputTokens: 12_000,
          byRole: { builder: { calls: 1, usd: 0.003 } },
          byPhase: {
            build: { calls: 1, usd: 0.003 },
            read: { calls: 0, usd: 0 },
            judge: { calls: 1, usd: 0.01 },
            runtime: { calls: 0, usd: 0 },
            reauthor: { calls: 0, usd: 0 },
            chat: { calls: 1, usd: 0.002 }
          }
        }
      }
    });
    expect(Object.keys((answered as { payload: { spend: object } }).payload.spend).sort()).toEqual(["builds", "byPhase", "byRole", "calls", "createdAt", "flowId", "largestInputTokens", "projectId", "spentUsd", "updatedAt"]);
    expect(await read("flow.other")).toEqual({ ok: true, payload: { spend: null } });
  });

  it("answers an unitemised record with null calls, phases, largest input and roles", async () => {
    const creationSpends = memoryStore();
    await creationSpends.save({ kind: "flow_creation_spend", projectId: "project.one", flowId: "flow.one", spentUsd: 0.05, builds: 2, createdAt: 1, updatedAt: 2 });
    expect(await readerOf(creationSpends)("flow.one")).toEqual({ ok: true, payload: { spend: { projectId: "project.one", flowId: "flow.one", spentUsd: 0.05, builds: 2, calls: null, byPhase: null, largestInputTokens: null, byRole: null, createdAt: 1, updatedAt: 2 } } });
  });
});
