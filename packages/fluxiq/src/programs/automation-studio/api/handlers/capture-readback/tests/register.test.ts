import { describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../../../_shared/api.ts";
import { fixedPolicySource, recordingSink } from "../../../../../_shared/tests/iam-registry-fixtures.ts";
import { IAM_USER_ACCESS } from "../../../../../../platform/iam/predefined/index.ts";
import type { AutomationStudioService } from "../../../../../../framework/automation-service/index.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../../api-contracts/automation.ts";
import { registerDatasetCaptureReadbackEndpoint, registerDatasetCaptureInventoryEndpoint } from "../index.ts";

const actor: ProgramApiActor = { userId: "alice", sessionId: "session.alice", roleId: "viewer", permissions: ["programs.read"], channel: "panel" };
const payload = { projectId: "project.one", captureId: "capture.one" };

function harness(hosted = false) {
  const audit = recordingSink();
  const registry = new GlobalProgramApiRegistry({ iam: hosted ? { profile: "service", source: fixedPolicySource([IAM_USER_ACCESS]), audit } : { audit } });
  registry.registerResourceOwners("project", { ownerOf: async id => id === "project.one" ? "alice" : "bob", recordOwner: async () => {} });
  const page = vi.fn(async (_input: unknown) => ({ capture: { synthetic: "review bytes intentionally only in response" } }));
  const inventory = vi.fn(async (_input: unknown) => ({ captures: [], checkpoint: "opaque", page: { nextCursor: null, exhausted: true } }));
  const assertProjectDomainAccess = vi.fn(async (_projectId: string, _domainId?: string | null) => {});
  const service = { runDatasets: { captureReadback: { page, inventory } }, assertProjectDomainAccess } as unknown as AutomationStudioService;
  registerDatasetCaptureReadbackEndpoint({ registry, service, identityAccess: undefined, clientGatewayBridge: undefined, clientGateway: undefined });
  registerDatasetCaptureInventoryEndpoint({ registry, service, identityAccess: undefined, clientGatewayBridge: undefined, clientGateway: undefined });
  return { registry, page, inventory, assertProjectDomainAccess, audit };
}

describe("authenticated original capture readback endpoint", () => {
  it("gates inventory by authenticated project/domain and actively refuses assistant calls", async () => {
    const h = harness();
    const request = { programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listDatasetCaptures, scope: { domainId: "example" }, payload: { projectId: "project.one" } };
    expect(await h.registry.call(request)).toMatchObject({ ok: false, errorCode: "authorization.required" });
    expect(await h.registry.call({ ...request, actor: { ...actor, permissions: [] } })).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(await h.registry.call({ ...request, actor, via: "assistant" })).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(h.assertProjectDomainAccess).not.toHaveBeenCalled();
    expect(h.inventory).not.toHaveBeenCalled();
    h.assertProjectDomainAccess.mockRejectedValueOnce(new Error("Automation Studio project is unavailable in this domain scope."));
    expect(await h.registry.call({ ...request, actor })).toMatchObject({ ok: false });
    expect(h.inventory).not.toHaveBeenCalled();
    const hosted = harness(true);
    expect(await hosted.registry.call({ ...request, actor, payload: { projectId: "project.foreign" } })).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(hosted.assertProjectDomainAccess).not.toHaveBeenCalled();
    expect(hosted.inventory).not.toHaveBeenCalled();
    expect(await h.registry.call({ ...request, actor, payload: { projectId: "project.one", authSessionId: "ignored transport only" } })).toMatchObject({ ok: true });
    expect(h.inventory).toHaveBeenCalledWith({ projectId: "project.one" });
    const registration = h.registry.endpoints().find(value => value.endpoint === request.endpoint)!;
    expect(registration).toMatchObject({ action: "studio:ListDatasetCaptures", accessLevel: "List", resource: { types: ["project"] }, assistant: { hidden: expect.any(String) } });
  });
  it("declares hidden programs.read access on the actual project's dataset/capture resource", () => {
    const { registry } = harness();
    const endpoint = registry.endpoints().find(value => value.endpoint === AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage)!;
    expect(endpoint).toMatchObject({ programId: "automation-studio", permission: "programs.read", classification: "read", action: "studio:GetDatasetCapturePage", accessLevel: "Read", assistant: { hidden: expect.any(String) }, resource: { types: ["project/dataset"] } });
    expect(endpoint.resource!.of({ programId: "automation-studio", endpoint: endpoint.endpoint, scope: {}, payload })).toEqual({ kind: "project-child", projectId: "project.one", child: "dataset", childId: "capture.one" });
  });

  it("refuses missing authentication and permission before domain or storage reads", async () => {
    const h = harness();
    expect(await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "example" }, payload })).toMatchObject({ ok: false, errorCode: "authorization.required" });
    expect(await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "example" }, actor: { ...actor, permissions: [] }, payload })).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(h.assertProjectDomainAccess).not.toHaveBeenCalled();
    expect(h.page).not.toHaveBeenCalled();
  });

  it("denies another project's owner before domain/storage and checks the actual domain before reading", async () => {
    const h = harness(true);
    expect(await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "example" }, actor, payload: { ...payload, projectId: "project.foreign" } })).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(h.assertProjectDomainAccess).not.toHaveBeenCalled();
    h.assertProjectDomainAccess.mockRejectedValueOnce(new Error("Automation Studio project is unavailable in this domain scope."));
    expect(await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "foreign" }, actor, payload })).toMatchObject({ ok: false });
    expect(h.assertProjectDomainAccess).toHaveBeenCalledWith("project.one", "foreign");
    expect(h.page).not.toHaveBeenCalled();
  });

  it("actively refuses an explicit assistant call instead of merely hiding the tool", async () => {
    const h = harness();
    expect(await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "example" }, actor, payload, via: "assistant" })).toMatchObject({ ok: false, errorCode: "authorization.forbidden" });
    expect(h.assertProjectDomainAccess).not.toHaveBeenCalled();
    expect(h.page).not.toHaveBeenCalled();
  });

  it("discards only generic transport auth metadata and audits no response source bytes", async () => {
    const h = harness();
    const result = await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "example" }, actor, payload: { ...payload, authSessionId: "never a capture grant" } });
    expect(result.ok).toBe(true);
    expect(h.page).toHaveBeenCalledWith(payload);
    expect(h.assertProjectDomainAccess.mock.invocationCallOrder[0]).toBeLessThan(h.page.mock.invocationCallOrder[0]!);
    expect(JSON.stringify(h.audit.records)).not.toContain("review bytes intentionally only in response");
    expect(JSON.stringify(h.audit.records)).not.toContain("never a capture grant");
    expect(await h.registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, scope: { domainId: "example" }, actor, payload: { ...payload, runId: "run.fake_owner" } })).toMatchObject({ ok: false, error: "capture.invalid_readback_request" });
  });
});
