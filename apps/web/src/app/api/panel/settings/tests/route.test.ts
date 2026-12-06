// The panel's unified settings route (settings plan, E7): a signed-in panel caller reads and sets
// workspace and project settings through `SettingsBinding` / `SettingsPanelStore`, with separate
// IAM actions for behaviour vs access settings, file source provenance (`from`), and plain
// validation errors for refused changes.

import { GlobalProgramApiRegistry, SettingsBinding, SettingsPanelStore, type GlobalProgramSettings } from "fluxiq";
import { IAM_ADMINISTRATOR_ACCESS } from "fluxiq/platform";
import { resolveSettings, SERVER_FILE_REGISTRY, type SettingsSourceValues } from "fluxiq/settings";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FLUXIQ_SESSION_COOKIE } from "../../../../../lib/session-cookie";
import { resetRouteRuntime, runtime } from "../../../../../lib/workspaces/routes/tests/route-runtime";
import { readPanelSettingsChange } from "../read-change";
import { GET, PUT } from "../route";
import type { PanelSettingsResponse } from "../types";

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

const URL_BASE = "https://panel.example.test/api/panel/settings";

function createBoundSettings(server: SettingsSourceValues = {}): { owner: object; panel: SettingsPanelStore; facade: GlobalProgramSettings } {
  const owner = {};
  const panel = new SettingsPanelStore();
  SettingsBinding.bind(owner, { server, panel });
  const facade: GlobalProgramSettings = {
    server: () => SettingsBinding.of(owner).server,
    workspace: () => SettingsBinding.of(owner).panel.workspace(),
    project: (projectId) => SettingsBinding.of(owner).panel.project(projectId),
    setWorkspace: (change) => SettingsBinding.of(owner).panel.setWorkspace(change),
    setProject: (projectId, change) => SettingsBinding.of(owner).panel.setProject(projectId, change),
    resolvedFor: async (projectId) => {
      const bound = SettingsBinding.of(owner);
      const workspace = await bound.panel.workspace();
      const project = projectId === undefined ? undefined : await bound.panel.project(projectId);
      return resolveSettings({
        registry: SERVER_FILE_REGISTRY,
        layers: {
          server: bound.server,
          workspace: { values: workspace },
          ...(project === undefined ? {} : { project: { values: project } })
        }
      });
    }
  };
  return { owner, panel, facade };
}

function registryWithActions(actions: readonly string[]) {
  return new GlobalProgramApiRegistry({
    iam: {
      profile: "service",
      workspaceId: "tenant-a",
      source: {
        resolvePolicySet: async () => ({
          identity: [{
            name: "CustomSettingsPolicy",
            kind: "identity",
            document: {
              Version: IAM_ADMINISTRATOR_ACCESS.document.Version,
              Statement: [{ Sid: "AllowNamedActions", Effect: "Allow", Action: [...actions], Resource: "*" }]
            }
          }],
          guardrails: [],
          sessions: [],
          boundary: null
        }),
        getRole: async () => null
      }
    }
  });
}

function request(init: { method?: "GET" | "PUT"; query?: string; body?: unknown; bearer?: string } = {}): Request {
  const headers = new Headers(init.bearer ? { authorization: `Bearer ${init.bearer}` } : { cookie: `${FLUXIQ_SESSION_COOKIE}=${runtime.sessions.a}` });
  if (init.method === "PUT") headers.set("content-type", "application/json");
  return new Request(`${URL_BASE}${init.query ?? ""}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.method === "PUT" ? { body: JSON.stringify(init.body) } : {})
  });
}

let bound: ReturnType<typeof createBoundSettings>;

beforeEach(async () => {
  await resetRouteRuntime();
  bound = createBoundSettings({
    from: "/etc/fluxiq/fluxiq.settings.json",
    values: {
      budgetUsd: 2,
      "permissions.askAtStart": "always",
      "server.signup": "off",
      "server.publicOrigin": "https://fluxiq.example.org"
    }
  });
  Object.assign(runtime.tenantA.programs, { settings: bound.facade });
});

describe("the panel's unified settings route", () => {
  it("returns effective values, setBy, file source (from), and kind for behaviour, access, and server settings", async () => {
    await bound.panel.setWorkspace({ budgetUsd: 5, offlineEngine: false });
    await bound.panel.setProject("project-1", { recordings: false });

    const response = await GET(request({ query: "?projectId=project-1" }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as PanelSettingsResponse;

    expect(body.canReadAccess).toBe(true);
    expect(body.serverFile).toBe("/etc/fluxiq/fluxiq.settings.json");
    expect(body.projectId).toBe("project-1");

    const budget = body.items.find((item) => item.key === "budgetUsd");
    expect(budget).toMatchObject({
      key: "budgetUsd",
      kind: "behaviour",
      value: 5,
      setBy: "workspace",
      serverValue: 2,
      serverFrom: "/etc/fluxiq/fluxiq.settings.json",
      workspaceValue: 5
    });

    const askAtStart = body.items.find((item) => item.key === "permissions.askAtStart");
    expect(askAtStart).toMatchObject({
      key: "permissions.askAtStart",
      kind: "access",
      value: "always",
      setBy: "server",
      from: "/etc/fluxiq/fluxiq.settings.json",
      serverValue: "always",
      serverFrom: "/etc/fluxiq/fluxiq.settings.json"
    });

    const recordings = body.items.find((item) => item.key === "recordings");
    expect(recordings).toMatchObject({
      key: "recordings",
      kind: "behaviour",
      value: false,
      setBy: "project",
      projectValue: false
    });

    const publicOrigin = body.items.find((item) => item.key === "server.publicOrigin");
    expect(publicOrigin).toMatchObject({
      key: "server.publicOrigin",
      kind: "server",
      value: "https://fluxiq.example.org",
      setBy: "server",
      from: "/etc/fluxiq/fluxiq.settings.json"
    });

    expect(body.resolved["budgetUsd"]).toMatchObject({ kind: "behaviour", value: 5, setBy: "workspace" });
    expect(body.resolved["permissions.askAtStart"]).toMatchObject({ kind: "access", value: "always", setBy: "server", from: "/etc/fluxiq/fluxiq.settings.json" });
  });

  it("sets and clears workspace and project values through SettingsPanelStore", async () => {
    const setWs = await PUT(request({ method: "PUT", body: { scope: "workspace", values: { retries: 6, offlineEngine: false } } }));
    expect(setWs.status).toBe(200);
    const afterWs = (await setWs.json()) as PanelSettingsResponse;
    expect(afterWs.resolved["retries"]).toMatchObject({ kind: "behaviour", value: 6, setBy: "workspace" });
    expect(afterWs.workspace).toEqual({ retries: 6, offlineEngine: false });

    const setProj = await PUT(request({ method: "PUT", body: { scope: "project", projectId: "project-1", values: { retries: 9, "permissions.askAtStart": "when-asked" } } }));
    expect(setProj.status).toBe(200);
    const afterProj = (await setProj.json()) as PanelSettingsResponse;
    expect(afterProj.resolved["retries"]).toMatchObject({ kind: "behaviour", value: 9, setBy: "project" });
    expect(afterProj.resolved["permissions.askAtStart"]).toMatchObject({ kind: "access", value: "when-asked", setBy: "project" });

    const clearProj = await PUT(request({ method: "PUT", body: { scope: "project", projectId: "project-1", values: { retries: null, "permissions.askAtStart": null } } }));
    expect(clearProj.status).toBe(200);
    const afterClear = (await clearProj.json()) as PanelSettingsResponse;
    expect(afterClear.resolved["retries"]).toMatchObject({ value: 6, setBy: "workspace" });
    expect(afterClear.resolved["permissions.askAtStart"]).toMatchObject({ value: "always", setBy: "server", from: "/etc/fluxiq/fluxiq.settings.json" });
  });

  it("enforces separate IAM actions for behaviour vs access reads and writes", async () => {
    // Behaviour-only policy: can read and edit behaviour, cannot read or edit access.
    runtime.tenantA.programs.api = registryWithActions(["studio:GetSettings", "studio:SetWorkspaceSettings", "studio:SetProjectSettings"]);

    // Unfiltered GET succeeds with behaviour items only and hides access & server items.
    const unfiltered = await GET(request());
    expect(unfiltered.status).toBe(200);
    const body = (await unfiltered.json()) as PanelSettingsResponse;
    expect(body.canReadAccess).toBe(false);
    expect(body.items.every((item) => item.kind === "behaviour")).toBe(true);
    expect(body.items.some((item) => item.key === "permissions.askAtStart")).toBe(false);

    // Explicit ?kind=access GET is refused 403.
    expect((await GET(request({ query: "?kind=access" }))).status).toBe(403);

    // Behaviour PUT is allowed.
    const okBehaviour = await PUT(request({ method: "PUT", body: { scope: "workspace", values: { retries: 7 } } }));
    expect(okBehaviour.status).toBe(200);
    expect(((await okBehaviour.json()) as PanelSettingsResponse).canReadAccess).toBe(false);

    // Access PUT (workspace and project) is refused 403.
    expect((await PUT(request({ method: "PUT", body: { scope: "workspace", values: { "permissions.askAtStart": "when-asked" } } }))).status).toBe(403);
    expect((await PUT(request({ method: "PUT", body: { scope: "project", projectId: "project-1", values: { "permissions.askAtStart": "when-asked" } } }))).status).toBe(403);

    // Mixed PUT (both behaviour and access) is refused 403 and writes NOTHING.
    expect((await PUT(request({ method: "PUT", body: { scope: "workspace", values: { retries: 12, "permissions.askAtStart": "when-asked" } } }))).status).toBe(403);
    expect(await bound.panel.workspace()).toEqual({ retries: 7 });

    // Access-only policy: can read and edit access, cannot read or edit behaviour.
    runtime.tenantA.programs.api = registryWithActions(["iam:GetAccessSettings", "iam:SetWorkspaceAccessSettings", "iam:SetProjectAccessSettings"]);
    expect((await GET(request({ query: "?kind=behaviour" }))).status).toBe(403);
    const okAccessGet = await GET(request({ query: "?kind=access" }));
    expect(okAccessGet.status).toBe(200);
    const accessBody = (await okAccessGet.json()) as PanelSettingsResponse;
    expect(accessBody.canReadAccess).toBe(true);
    expect(accessBody.items.some((item) => item.key === "permissions.askAtStart")).toBe(true);
    expect(accessBody.items.some((item) => item.kind === "behaviour")).toBe(false);

    expect((await PUT(request({ method: "PUT", body: { scope: "workspace", values: { retries: 8 } } }))).status).toBe(403);
    expect((await PUT(request({ method: "PUT", body: { scope: "workspace", values: { "permissions.askAtStart": "when-asked" } } }))).status).toBe(200);
    expect(await bound.panel.workspace()).toEqual({ retries: 7, "permissions.askAtStart": "when-asked" });
  });

  it("refuses a paired client: configuration is the panel's", async () => {
    expect((await GET(request({ bearer: "browser-a-token" }))).status).toBe(403);
    expect((await PUT(request({ method: "PUT", bearer: "browser-a-token", body: { scope: "workspace", values: { recordings: false } } }))).status).toBe(403);
    expect(await bound.panel.workspace()).toEqual({});
  });

  it("refuses invalid bodies, unknown keys, server-only settings, pointer records, and out-of-range values with 400", async () => {
    expect((await GET(request({ query: "?kind=server" }))).status).toBe(400);

    for (const body of [
      null,
      [],
      {},
      { scope: "workspace", values: {} },
      { scope: "team", values: { recordings: true } },
      { scope: "project", values: { recordings: true } },
      { scope: "workspace", projectId: "p", values: { recordings: true } },
      { scope: "workspace", values: { retrys: 4 } },
      { scope: "workspace", values: { "server.publicOrigin": "https://other.example" } },
      { scope: "workspace", values: { "server.signup": "open" } },
      { scope: "workspace", values: { "models.keyChoice": "k1" } },
      { scope: "workspace", values: { "deadlines.llmCallMs": 90000 } },
      { scope: "project", projectId: "p1", values: { "assistant.allowanceUsd": 1 } }
    ]) {
      const answered = await PUT(request({ method: "PUT", body }));
      expect([body, answered.status]).toEqual([body, 400]);
    }

    const typo = readPanelSettingsChange({ scope: "workspace", values: { retrys: 4 } });
    expect(typo.ok).toBe(false);
    if (!typo.ok) expect(typo.error).toContain("Did you mean retries?");

    const serverOnly = readPanelSettingsChange({ scope: "workspace", values: { "server.signup": "open" } });
    expect(serverOnly.ok).toBe(false);
    if (!serverOnly.ok) expect(serverOnly.error).toContain("access setting");
  });
});
