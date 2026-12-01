// The panel's offline settings route (t1114 I-7): a signed-in panel caller reads and sets the workspace's pair and a
// project's, decided by IAM on the workspace or that project, with every other body refused in words. That the runtime's
// store keeps what is set and an attempt resolves it is Core's test (`programs/_shared/tests/fluxnodes/tests/offline-settings.test.ts`).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FLUXIQ_SESSION_COOKIE } from "../../../../../lib/session-cookie";
import { resetRouteRuntime, runtime } from "../../../../../lib/workspaces/routes/tests/route-runtime";
import { readOfflineSettingsChange } from "../offline-settings-change";
import { GET, POST } from "../route";

vi.mock("../../../../../lib/fluxiq", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { getFluxIQWorkspaces: () => runtime.manager, getFluxIQWebRuntimeStatus: runtime.presenter, isCurrentFluxIQPrimary: (instance: unknown) => instance === runtime.primary };
});
vi.mock("../../../../../server/provisioning-listener", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { getPlatformServices: async () => ({ store: runtime.store }) };
});
vi.mock("../../../../../server/browser-trust", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { resolveServiceClientHttpRoute: runtime.resolveBrowser };
});

const URL_BASE = "https://panel.example.test/api/panel/offline-settings";
const RESOLVED = { recordings: { value: false, setBy: "project" }, offlineEngine: { value: true, setBy: "default" } };

function settings() {
  return {
    workspace: vi.fn(async () => ({ offlineEngine: false })),
    project: vi.fn(async () => ({ recordings: false })),
    setWorkspace: vi.fn(async (change: object) => change),
    setProject: vi.fn(async (_projectId: string, change: object) => change),
    resolvedFor: vi.fn(async () => RESOLVED)
  };
}
let tenantA: ReturnType<typeof settings>;

function request(init: { method?: "GET" | "POST"; query?: string; body?: unknown; bearer?: string } = {}): Request {
  const headers = new Headers(init.bearer ? { authorization: `Bearer ${init.bearer}` } : { cookie: `${FLUXIQ_SESSION_COOKIE}=${runtime.sessions.a}` });
  if (init.method === "POST") headers.set("content-type", "application/json");
  return new Request(`${URL_BASE}${init.query ?? ""}`, { method: init.method ?? "GET", headers, ...(init.method === "POST" ? { body: JSON.stringify(init.body) } : {}) });
}

beforeEach(async () => {
  await resetRouteRuntime();
  tenantA = settings();
  Object.assign(runtime.tenantA.programs, { offlineSettings: tenantA });
});

describe("the panel's offline settings route", () => {
  it("reads the workspace's pair, and a project's with what an attempt there resolves to", async () => {
    expect(await (await GET(request())).json()).toEqual({ workspace: { offlineEngine: false } });
    expect(await (await GET(request({ query: "?projectId=project-1" }))).json()).toEqual({ workspace: { offlineEngine: false }, project: { recordings: false }, resolved: RESOLVED });
    expect(tenantA.resolvedFor).toHaveBeenCalledWith("project-1");
  });

  it("sets the workspace's pair and a project's in the caller's own workspace", async () => {
    expect(await (await POST(request({ method: "POST", body: { scope: "workspace", offlineEngine: false } }))).json()).toEqual({ workspace: { offlineEngine: false } });
    expect(tenantA.setWorkspace).toHaveBeenCalledWith({ offlineEngine: false });
    const project = await POST(request({ method: "POST", body: { scope: "project", projectId: "project-1", recordings: false, offlineEngine: null } }));
    expect(await project.json()).toEqual({ project: { recordings: false, offlineEngine: null }, resolved: RESOLVED });
    expect(tenantA.setProject).toHaveBeenCalledWith("project-1", { recordings: false, offlineEngine: null });
  });

  it("refuses a paired client: configuration is the panel's", async () => {
    expect((await GET(request({ bearer: "browser-a-token" }))).status).toBe(403);
    expect((await POST(request({ method: "POST", bearer: "browser-a-token", body: { scope: "workspace", recordings: false } }))).status).toBe(403);
    expect(tenantA.setWorkspace).not.toHaveBeenCalled();
  });

  it("refuses a caller IAM grants nothing", async () => {
    runtime.policies.set("tenant-a", "none");
    expect((await POST(request({ method: "POST", body: { scope: "workspace", recordings: false } }))).status).toBe(403);
    expect((await POST(request({ method: "POST", body: { scope: "project", projectId: "project-1", recordings: false } }))).status).toBe(403);
    expect(tenantA.setWorkspace).not.toHaveBeenCalled();
    expect(tenantA.setProject).not.toHaveBeenCalled();
  });

  it("refuses a body that is not a change, in words", async () => {
    for (const body of [null, [], {}, { scope: "workspace" }, { scope: "team", recordings: true }, { scope: "workspace", recordings: "off" }, { scope: "workspace", recordings: true, extra: 1 }, { scope: "project", recordings: true }, { scope: "workspace", projectId: "p", recordings: true }]) {
      const answered = await POST(request({ method: "POST", body }));
      expect([body, answered.status]).toEqual([body, 400]);
    }
    expect(readOfflineSettingsChange({ scope: "project", projectId: " p ", offlineEngine: true })).toEqual({ ok: true, value: { scope: { kind: "project", projectId: "p" }, values: { offlineEngine: true } } });
    expect(tenantA.setWorkspace).not.toHaveBeenCalled();
  });
});
