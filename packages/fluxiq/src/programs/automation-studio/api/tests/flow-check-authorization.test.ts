// @fluxiq-test-group real-sql
// A Flow's standing result-check authorization went with the unattended run that spent it (t1114 B16). A request that
// still names one has it ignored, never refused, and a Flow that stored one before still reads and updates.
// Through the real endpoints, over stores on disk. Every id here is a dummy.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { registerAutomationStudioApi } from "../handlers/index.ts";

const STORED = { authorizationId: "result-check:own", authorizedByUserId: "user.owner", grantedThrough: { kind: "person" }, keyId: "key.own", maxTotalCostUsd: 1, maxCostUsdPerCall: 0.1, grantedAtMs: 1, expiresAtMs: 2 };
const ACTOR: ProgramApiActor = { userId: "user.owner", sessionId: "session.owner", roleId: "admin", permissions: ["programs.read", "programs.write", "flows.write"] } as ProgramApiActor;

describe("a Flow's retired result-check authorization, through the endpoints", () => {
  let root = "";
  let service: AutomationStudioService;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-check-authorization-"));
    service = new AutomationStudioService({ dataDir: path.join(root, ".fluxiq", "data"), seedFixture: false });
  });
  afterEach(async () => {
    await service.close?.();
    await rm(root, { recursive: true, force: true });
  });

  async function flowAndCaller() {
    const project = await service.createProject({ name: "Checks", domainId: "example" });
    const flow = await service.createFlow({ projectId: project.id, flowId: "flow.checks", name: "Checks" });
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, service);
    const call = (endpoint: string, payload: Record<string, unknown>) => registry.call({ programId: "automation-studio", endpoint, scope: {}, actor: ACTOR, payload });
    return { project, flow, call };
  }

  it("ignores a request's resultCheckAuthorization and grants nothing", async () => {
    const { project, flow, call } = await flowAndCaller();
    const answer = await call(AUTOMATION_STUDIO_ENDPOINTS.updateFlowSettings, { projectId: project.id, flowId: flow.flowId, flow: { name: "Renamed" }, resultCheckAuthorization: { keyId: "key.own", maxTotalCostUsd: 1, maxCostUsdPerCall: 0.1 } });
    expect(answer.error).toBeUndefined();
    const stored = await service.getFlow(project.id, flow.flowId);
    expect(stored.name).toBe("Renamed");
    expect(JSON.stringify(stored.metadata ?? {})).not.toContain("key.own");
  });

  it("still reads and updates a Flow that stored one before", async () => {
    const { project, flow, call } = await flowAndCaller();
    const metadata = { ...flow.metadata, trainingModeSettings: { resultCheck: { schedule: { enabled: true }, authorization: STORED } } };
    expect((await call(AUTOMATION_STUDIO_ENDPOINTS.saveFlow, { projectId: project.id, flow: { ...flow, metadata } })).error).toBeUndefined();
    const answer = await call(AUTOMATION_STUDIO_ENDPOINTS.updateFlowSettings, { projectId: project.id, flowId: flow.flowId, flow: { description: "Still works" } });
    expect(answer.error).toBeUndefined();
    expect((await service.getFlow(project.id, flow.flowId)).description).toBe("Still works");
    expect((await call(AUTOMATION_STUDIO_ENDPOINTS.getFlowMetadataDetail, { projectId: project.id, flowId: flow.flowId })).error).toBeUndefined();
  });
});
