// @fluxiq-test-group real-sql
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseAutomationStudioDatasetCaptureReadbackPage, parseAutomationStudioDatasetCaptureInventoryPage } from "@fluxiq/contracts/records";
import { GlobalProgramApiRegistry } from "../../../../../_shared/api.ts";
import type { FluxIQ } from "../../../../../../framework/index.ts";
import type { AutomationStudioService } from "../../../../../../framework/automation-service/index.ts";
import { AutomationStudioRunDatasets } from "../../../../../../framework/automation-service/service/datasets/index.ts";
import type { AutomationStudioProjectStore } from "../../../../../../framework/automation-service/service/projects/index.ts";
import { beginCapture, captureChunk, captureFixture, finishCapture } from "../../../../../../framework/persistence/automation/project/dataset-captures/tests/fixture.ts";
import { handleProgramRequest, type ProgramRouteIdentityAuthority } from "../../../../../../server/program-route/index.ts";
import { AUTOMATION_STUDIO_ENDPOINTS, type DatasetCapturePageRequest } from "../../../../../../api-contracts/index.ts";
import { registerDatasetCaptureReadbackEndpoint, registerDatasetCaptureInventoryEndpoint } from "../index.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
beforeEach(async () => { fixture = await captureFixture(); });
afterEach(async () => {
  vi.restoreAllMocks();
  await fixture.close();
});

it("continues separate authenticated cookie calls on one service and explicitly expires old cursors after service recreation", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const bytes = Buffer.from(JSON.stringify({ value: "synthetic complete original ".repeat(24000) }));
  await store.append(captureChunk(ref.captureId, 0, bytes));
  await store.finish(finishCapture(ref.captureId, bytes));
  const projects = { findProjectSummary: async () => ({}) } as unknown as AutomationStudioProjectStore;
  const domain = vi.fn(async (projectId: string, domainId?: string | null) => {
    if (projectId !== "project.one" || domainId !== "example") throw new Error("Automation Studio project is unavailable in this domain scope.");
  });
  const identityAuthority: ProgramRouteIdentityAuthority = {
    validateSession: async sessionId => sessionId === "synthetic.panel.cookie" ? { user: { id: "alice" }, role: { id: "viewer", permissions: ["programs.read"] }, session: { expiresAtMs: Date.now() + 60000 } } : null,
    snapshot: async () => ({ users: [], roles: [] })
  };
  function server() {
    const registry = new GlobalProgramApiRegistry();
    const runDatasets = new AutomationStudioRunDatasets(projects, fixture.pool);
    const service = { runDatasets, assertProjectDomainAccess: domain } as unknown as AutomationStudioService;
    registerDatasetCaptureReadbackEndpoint({ registry, service, identityAccess: undefined, clientGatewayBridge: undefined, clientGateway: undefined });
    registerDatasetCaptureInventoryEndpoint({ registry, service, identityAccess: undefined, clientGatewayBridge: undefined, clientGateway: undefined });
    const fluxiq = { programs: { api: registry, automationStudio: service, secretKeys: { credentialUnlocks: { presentPanelSession: async () => {} } } } } as unknown as FluxIQ;
    return { fluxiq, runDatasets };
  }
  const first = server();
  const pageSpy = vi.spyOn(first.runDatasets.captureReadback, "page");
  const call = (host: ReturnType<typeof server>, payload: DatasetCapturePageRequest | Record<string, unknown>, domainId = "example", sessionId = "synthetic.panel.cookie") => handleProgramRequest({ method: "POST", url: `https://panel.example.test/api/programs/automation-studio/${AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage}?domainId=${domainId}`, programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage, sessionId, authorization: null, readJson: async () => payload }, { fluxiq: host.fluxiq, identityAuthority });
  const inventoryCall = (payload: Record<string, unknown>) => handleProgramRequest({ method: "POST", url: `https://panel.example.test/api/programs/automation-studio/${AUTOMATION_STUDIO_ENDPOINTS.listDatasetCaptures}?domainId=example`, programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listDatasetCaptures, sessionId: "synthetic.panel.cookie", authorization: null, readJson: async () => payload }, { fluxiq: first.fluxiq, identityAuthority });
  const before = await inventoryCall({ projectId: "project.one" });
  expect(before.status).toBe(200);
  const baseline = parseAutomationStudioDatasetCaptureInventoryPage(JSON.parse(before.body).payload);
  if (!baseline.ok) throw new Error("test.invalid_baseline");
  const added = await beginCapture(store);
  await store.fail({ captureId: added.captureId, issue: "source.interrupted" });
  const after = await inventoryCall({ projectId: "project.one", afterCheckpoint: baseline.page.checkpoint });
  expect(after.status).toBe(200);
  const discovered = parseAutomationStudioDatasetCaptureInventoryPage(JSON.parse(after.body).payload);
  if (!discovered.ok) throw new Error("test.invalid_inventory");
  expect(discovered.page.captures.map(head => [head.receipt.captureId, head.receipt.state, head.owner.runId])).toEqual([[added.captureId, "failed", null]]);
  const initial = await call(first, { projectId: "project.one", captureId: ref.captureId });
  expect(initial.status).toBe(200);
  expect(Buffer.byteLength(initial.body)).toBeLessThanOrEqual(256 * 1024);
  const parsed = parseAutomationStudioDatasetCaptureReadbackPage(JSON.parse(initial.body).payload);
  if (!parsed.ok || parsed.page.page.nextCursor === null) throw new Error("test.missing_continuation");
  const cursor = parsed.page.page.nextCursor;
  expect(pageSpy).toHaveBeenCalledWith({ projectId: "project.one", captureId: ref.captureId });
  const next = await call(first, { projectId: "project.one", captureId: ref.captureId, cursor });
  expect(next.status).toBe(200);
  const continued = parseAutomationStudioDatasetCaptureReadbackPage(JSON.parse(next.body).payload);
  if (!continued.ok) throw new Error("test.invalid_continuation");
  expect(continued.page.fragments[0]!.byteOffset).toBeGreaterThan(0);
  const restarted = await call(server(), { projectId: "project.one", captureId: ref.captureId, cursor });
  expect(restarted.status).toBe(400);
  expect(JSON.parse(restarted.body)).toMatchObject({ ok: false, error: "capture.cursor_expired" });
  const priorCalls = pageSpy.mock.calls.length;
  expect((await call(first, { projectId: "project.one", captureId: ref.captureId }, "foreign")).status).toBe(400);
  expect((await call(first, { projectId: "project.one", captureId: ref.captureId, unknown: "private raw sentinel" })).status).toBe(400);
  expect((await call(first, { projectId: "project.one", captureId: ref.captureId }, "example", "revoked.cookie")).status).toBe(401);
  expect(pageSpy).toHaveBeenCalledTimes(priorCalls);
});
