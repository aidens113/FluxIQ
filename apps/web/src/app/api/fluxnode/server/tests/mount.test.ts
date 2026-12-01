// The panel's FluxNode mount (t1114 B5) over the panel's own route machinery, with the multi-tenant fixture the
// workspace route tests use: each credential proved and its person's workspace selected (tenant isolation), the
// same-origin check for the panel's sign-in, a revoked client or key and a missing permission refused in the
// contracts' error shape, and the FluxNode service always called as the person, never the open-mode owner.
import { KeySessionError, keySessionActorId, readKeySessionActorId } from "fluxiq/platform";
import { mountFluxNodeRequest } from "fluxiq/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FLUXIQ_SESSION_COOKIE } from "../../../../../lib/session-cookie";
import { resetRouteRuntime, runtime } from "../../../../../lib/workspaces/routes/tests/route-runtime";
import { fluxNodeMountPorts } from "../ports";
import type { FluxNodeApiKeyDeps } from "../select-api-key";

vi.mock("../../../../../lib/fluxiq", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { getFluxIQWorkspaces: () => runtime.manager, getFluxIQWebRuntimeStatus: runtime.presenter, isCurrentFluxIQPrimary: (instance: unknown) => instance === runtime.primary, getFluxIQAfterReload: async () => runtime.primary };
});
vi.mock("../../../../../server/provisioning-listener", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { getPlatformServices: async () => ({ store: runtime.store }) };
});
vi.mock("../../../../../server/browser-trust", async () => {
  const { runtime } = await import("../../../../../lib/workspaces/routes/tests/route-runtime");
  return { resolveServiceClientHttpRoute: runtime.resolveBrowser };
});

const PANEL = "https://panel.example.test";
const KEY = `fxs1.${Buffer.alloc(32, 7).toString("base64url")}`;
const KEY_ID = "fxk_ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const STATE = { runId: "run_1", name: "notes.today", state: "running", startedAt: 1, eventsPath: "/api/fluxnode/v1/runs/run_1/events", cost: { calls: 0, tokens: 0, usd: 0 } };

/** A tenant's FluxNode service as far as these calls reach it. */
function fluxNodes() {
  return {
    start: vi.fn(async () => ({ ok: true, value: STATE })),
    get: vi.fn(async () => ({ ok: true, value: STATE })),
    list: vi.fn(async () => ({ ok: true, value: { runs: [] } })),
    stop: vi.fn(async () => ({ ok: true, value: STATE }))
  };
}
let services: { a: ReturnType<typeof fluxNodes>; b: ReturnType<typeof fluxNodes>; primary: ReturnType<typeof fluxNodes> };
const keys = { revoked: false, failing: false };

const apiKeys: FluxNodeApiKeyDeps = {
  keySessions: async () => ({
    authenticate: async (token: string) => {
      if (keys.failing) throw new Error("synthetic key store path");
      if (token !== KEY || keys.revoked) throw new KeySessionError("key.unauthorized");
      return { principal: { type: "user", id: "person-a", workspaceId: "tenant-a", frn: "frn:fluxiq:iam:tenant-a:user/person-a" }, keyId: KEY_ID, createdAtMs: 1, expiresAtMs: Date.now() + 60_000 };
    }
  }),
  workspaces: () => runtime.manager as unknown as ReturnType<FluxNodeApiKeyDeps["workspaces"]>
};

function call(path: string, init: { method?: "GET" | "POST"; cookie?: string; bearer?: string; origin?: string; body?: unknown } = {}): Request {
  const headers = new Headers();
  if (init.cookie) headers.set("cookie", `${FLUXIQ_SESSION_COOKIE}=${init.cookie}`);
  if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
  if (init.origin) headers.set("origin", init.origin);
  if (init.method === "POST") headers.set("content-type", "application/json");
  return new Request(`${PANEL}/api/fluxnode/v1${path}`, { method: init.method ?? "GET", headers, ...(init.method === "POST" ? { body: JSON.stringify(init.body ?? {}) } : {}) });
}

async function answer(request: Request): Promise<{ status: number; body: { error?: { code: string } } & Record<string, unknown> }> {
  const response = await mountFluxNodeRequest(request, fluxNodeMountPorts(apiKeys));
  return { status: response.status, body: await response.json() as { error?: { code: string } } };
}

beforeEach(async () => {
  await resetRouteRuntime();
  services = { a: fluxNodes(), b: fluxNodes(), primary: fluxNodes() };
  Object.assign(runtime.tenantA.programs, { fluxNodes: services.a });
  Object.assign(runtime.tenantB.programs, { fluxNodes: services.b });
  Object.assign(runtime.primary.programs, { fluxNodes: services.primary });
  Object.assign(keys, { revoked: false, failing: false });
});

describe("the panel's FluxNode mount", () => {
  it("refuses a call with no credential, reaching no workspace", async () => {
    expect(await answer(call("/runs"))).toMatchObject({ status: 401, body: { error: { code: "unauthenticated" } } });
    expect(runtime.manager.acquire).not.toHaveBeenCalled();
  });

  it("serves the panel's sign-in from the panel's own origin as its person, in that person's own workspace only", async () => {
    expect(await answer(call("/runs", { method: "POST", cookie: runtime.sessions.a, origin: PANEL, body: { name: "notes.today" } }))).toMatchObject({ status: 200, body: { runId: "run_1" } });
    expect(services.a.start).toHaveBeenCalledWith({ principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "person-a", actorSessionId: runtime.sessions.a }, { name: "notes.today" });
    expect(runtime.releases.a).toHaveBeenCalled();
    expect(await answer(call("/runs/run_1", { cookie: runtime.sessions.b }))).toMatchObject({ status: 200 });
    expect(services.b.get).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: "person-b" }), "run_1");
    expect(services.a.get).not.toHaveBeenCalled();
    expect(services.primary.start).not.toHaveBeenCalled();
  });

  it("refuses the panel's sign-in from another site, and a write that shows no origin, before any workspace is selected", async () => {
    expect(await answer(call("/runs", { method: "POST", cookie: runtime.sessions.a, origin: "https://evil.example", body: { name: "notes.today" } }))).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
    expect(await answer(call("/runs/run_1/stop", { method: "POST", cookie: runtime.sessions.a }))).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
    expect(runtime.manager.acquire).not.toHaveBeenCalled();
    expect(services.a.start).not.toHaveBeenCalled();
    expect(services.a.stop).not.toHaveBeenCalled();
  });

  it("serves a paired client's token as the person who approved it, through their gateway session, and refuses it once revoked", async () => {
    expect(await answer(call("/runs/run_1", { bearer: "browser-a-token", cookie: runtime.sessions.b }))).toMatchObject({ status: 200 });
    expect(services.a.get).toHaveBeenCalledWith({ principal: "person", policy: "FluxNodeRunner", via: "paired_client", actorUserId: "person-a", actorSessionId: "client-gateway:gateway-a" }, "run_1");
    expect(services.b.get).not.toHaveBeenCalled();
    runtime.browserSession = null;
    expect(await answer(call("/runs/run_1", { bearer: "browser-a-token" }))).toMatchObject({ status: 401, body: { error: { code: "unauthenticated" } } });
  });

  it("refuses a paired client whose person was disabled", async () => {
    await runtime.identity.updateUser({ id: "person-a", enabled: false });
    expect(await answer(call("/runs/run_1", { bearer: "browser-a-token" }))).toMatchObject({ status: 401, body: { error: { code: "unauthenticated" } } });
    expect(services.a.get).not.toHaveBeenCalled();
  });

  it("serves an API key in the one workspace it was enrolled for, and refuses a wrong or revoked key, or a key store that cannot answer", async () => {
    expect(await answer(call("/runs?limit=5", { bearer: KEY }))).toMatchObject({ status: 200, body: { runs: [] } });
    // The run's payer is the key session, named by the digest the key store keeps and never by the bearer, so Secret
    // Keys proves that session again at each release of the person's own model key (Core's key-session-payment test).
    const payer = keySessionActorId({ keyId: KEY_ID, token: KEY });
    expect(services.a.list).toHaveBeenCalledWith({ principal: "person", policy: "FluxNodeRunner", via: "api_key", actorUserId: "person-a", actorSessionId: payer }, { limit: 5 });
    expect(payer).not.toContain(KEY.slice(5));
    expect(readKeySessionActorId(payer)).toEqual({ keyId: KEY_ID, sessionRef: expect.stringMatching(/^[0-9a-f]{64}$/u) });
    expect(runtime.manager.acquire).toHaveBeenCalledWith("tenant-a");
    expect(runtime.releases.a).toHaveBeenCalled();
    expect(await answer(call("/runs", { bearer: `fxs1.${"b".repeat(43)}` }))).toMatchObject({ status: 401, body: { error: { code: "unauthenticated" } } });
    keys.revoked = true;
    expect(await answer(call("/runs", { bearer: KEY }))).toMatchObject({ status: 401, body: { error: { code: "unauthenticated" } } });
    keys.revoked = false;
    keys.failing = true;
    expect(await answer(call("/runs", { bearer: KEY }))).toMatchObject({ status: 503, body: { error: { code: "internal" } } });
    expect(services.a.list).toHaveBeenCalledTimes(1);
  });

  it("on the hosted service, lets a member's policy start a run and then read, list and stop it, as that member", async () => {
    runtime.policies.set("tenant-a", "user");
    const member = { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "person-a", actorSessionId: runtime.sessions.a };
    expect(await answer(call("/runs", { method: "POST", cookie: runtime.sessions.a, origin: PANEL, body: { name: "notes.today" } }))).toMatchObject({ status: 200 });
    expect(await answer(call("/runs/run_1", { cookie: runtime.sessions.a }))).toMatchObject({ status: 200, body: { runId: "run_1" } });
    expect(await answer(call("/runs?limit=5", { cookie: runtime.sessions.a }))).toMatchObject({ status: 200, body: { runs: [] } });
    expect(await answer(call("/runs/run_1/stop", { method: "POST", cookie: runtime.sessions.a, origin: PANEL, body: {} }))).toMatchObject({ status: 200 });
    // IAM lets members reach runs; which runs is the service's: it is asked as this member, and answers only their own.
    expect(services.a.get).toHaveBeenCalledWith(member, "run_1");
    expect(services.a.list).toHaveBeenCalledWith(member, { limit: 5 });
    expect(services.a.stop).toHaveBeenCalledWith(member, "run_1", expect.anything());
  });

  it("refuses every credential where IAM grants the person nothing in their workspace", async () => {
    runtime.policies.set("tenant-a", "none");
    for (const request of [call("/runs", { method: "POST", cookie: runtime.sessions.a, origin: PANEL, body: { name: "notes.today" } }), call("/runs/run_1", { bearer: "browser-a-token" }), call("/runs/run_1", { bearer: KEY })]) {
      expect(await answer(request)).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
    }
    expect(services.a.start).not.toHaveBeenCalled();
    expect(services.a.get).not.toHaveBeenCalled();
  });
});
