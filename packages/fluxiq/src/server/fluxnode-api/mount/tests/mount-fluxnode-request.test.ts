// The FluxNode API mounted for signed-in people (t1114 B5), over web-standard requests and a fake service: each
// credential kind (an API key, a paired client's token, the panel's session cookie) reaching the service as that
// person, the panel's same-origin check for cookie calls, the server's refusals (unauthenticated, revoked or
// disabled, a missing permission, authority it could not check) in the contracts' error shape, the selection held
// for exactly as long as the answer, and an event stream that ends when the person's authority lapses.
import { fluxNodeErrorBodySchema, parseFluxNodeEventFrame, type FluxNodeApiEndpoint } from "@fluxiq/contracts/fluxnode";
import { beforeEach, describe, expect, it } from "vitest";
import { fluxNodeCredentialOf, type FluxNodeCredential } from "../credential-of.ts";
import { mountFluxNodeRequest, type FluxNodeMountPorts, type FluxNodeMountRefusal } from "../mount-fluxnode-request.ts";
import { fluxNodeSessionOriginRefusal } from "../session-origin-refusal.ts";
import { createFakeFluxNodeService, fakeEvent, FAKE_RUN_STATE, type FakeFluxNodeService } from "../../tests/fake-fluxnode-service.ts";

const PANEL = "https://panel.example.test";
const BASE = `${PANEL}/api/fluxnode/v1`;
const KEY = `fxs1.${"k".repeat(43)}`;
const COOKIE = "fluxiq_session=session-ana";

type Seen = { credential: Exclude<FluxNodeCredential, { kind: "none" }>; endpoint: FluxNodeApiEndpoint; method: string };

/** A server's ports: who each credential is, which endpoints need which permission, and what each selection held. */
function server(service: FakeFluxNodeService) {
  const seen: Seen[] = [];
  const released: string[] = [];
  const state = { revoked: new Set<string>(), missingPermission: new Set<FluxNodeApiEndpoint>(), unavailable: false, lapseAfter: Infinity, revalidations: 0 };
  const people: Record<string, { userId: string; sessionId: string }> = {
    "session-ana": { userId: "user.ana", sessionId: "session-ana" },
    "pair-ana": { userId: "user.ana", sessionId: "client-gateway:gateway-ana" },
    [KEY]: { userId: "user.ana", sessionId: "api-key:key-ana" }
  };
  const ports: FluxNodeMountPorts = {
    sessionIdOf: (request) => /fluxiq_session=([^;]+)/u.exec(request.headers.get("cookie") ?? "")?.[1] ?? null,
    panelOrigin: () => PANEL,
    select: async ({ credential, endpoint, method }) => {
      seen.push({ credential, endpoint, method });
      const proof = credential.kind === "panel-session" ? credential.sessionId : credential.token;
      const refuse = (status: FluxNodeMountRefusal["status"], message: string) => ({ ok: false as const, refusal: { status, message } });
      if (state.unavailable) return refuse(503, "Request authority could not be verified.");
      const person = people[proof];
      if (!person || state.revoked.has(proof)) return refuse(401, "Authentication required");
      if (state.missingPermission.has(endpoint)) return refuse(403, "Permission required: runtime.control");
      return { ok: true as const, selection: {
        service, actorUserId: person.userId, actorSessionId: person.sessionId,
        revalidate: async () => ++state.revalidations <= state.lapseAfter,
        release: () => { released.push(proof); }
      } };
    }
  };
  return { ports, seen, released, state };
}

function call(path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Request {
  const method = init.method ?? "GET";
  const headers: Record<string, string> = { ...(method === "POST" ? { "content-type": "application/json" } : {}), ...init.headers };
  return new Request(`${BASE}${path}`, { method, headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
}

async function expectError(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  const parsed = fluxNodeErrorBodySchema.safeParse(await response.json());
  expect(parsed.success).toBe(true);
  if (parsed.success) expect(parsed.data.error.code).toBe(code);
  expect([...response.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
}

let service: FakeFluxNodeService;
let mounted: ReturnType<typeof server>;
beforeEach(() => {
  service = createFakeFluxNodeService([fakeEvent(1, "step"), fakeEvent(2, "cost")]);
  mounted = server(service);
});

describe("who calls", () => {
  it("refuses a call with no credential as unauthenticated, before any selection or service call", async () => {
    await expectError(await mountFluxNodeRequest(call("/runs"), mounted.ports), 401, "unauthenticated");
    await expectError(await mountFluxNodeRequest(call("/runs", { method: "POST", body: { name: "notes.today" }, headers: { origin: PANEL } }), mounted.ports), 401, "unauthenticated");
    expect(mounted.seen).toEqual([]);
    expect(service.calls).toEqual([]);
  });

  it("serves the panel's session as its person, from the panel's own origin, and their own session pays", async () => {
    const started = await mountFluxNodeRequest(call("/runs", { method: "POST", body: { name: "notes.today" }, headers: { cookie: COOKIE, origin: PANEL, "sec-fetch-site": "same-origin" } }), mounted.ports);
    expect(started.status).toBe(200);
    expect(await started.json()).toEqual(FAKE_RUN_STATE);
    expect(service.calls.at(-1)).toEqual({ method: "start", caller: { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session-ana" }, args: [{ name: "notes.today" }] });
    expect(mounted.seen.at(-1)).toEqual({ credential: { kind: "panel-session", sessionId: "session-ana" }, endpoint: "runs", method: "POST" });
    const read = await mountFluxNodeRequest(call("/runs/run_1", { headers: { cookie: COOKIE, "sec-fetch-site": "same-origin" } }), mounted.ports);
    expect(read.status).toBe(200);
    expect(mounted.released).toEqual(["session-ana", "session-ana"]);
  });

  it("refuses a cookie call from another site, and a cookie write that shows no origin at all", async () => {
    const forged = [
      call("/runs", { method: "POST", body: { name: "notes.today" }, headers: { cookie: COOKIE, origin: "https://evil.example" } }),
      call("/runs", { method: "POST", body: { name: "notes.today" }, headers: { cookie: COOKIE, origin: "http://panel.example.test" } }),
      call("/runs", { method: "POST", body: { name: "notes.today" }, headers: { cookie: COOKIE, origin: "null" } }),
      call("/runs/run_1/stop", { method: "POST", body: {}, headers: { cookie: COOKIE, "sec-fetch-site": "cross-site" } }),
      call("/runs/run_1/stop", { method: "POST", body: {}, headers: { cookie: COOKIE, "sec-fetch-site": "same-site", origin: PANEL } }),
      call("/runs/run_1/stop", { method: "POST", body: {}, headers: { cookie: COOKIE } }),
      call("/runs/run_1/stop", { method: "POST", body: {}, headers: { cookie: COOKIE, "sec-fetch-site": "none" } }),
      call("/runs", { headers: { cookie: COOKIE, "sec-fetch-site": "cross-site" } })
    ];
    for (const request of forged) await expectError(await mountFluxNodeRequest(request, mounted.ports), 403, "forbidden");
    expect(mounted.seen).toEqual([]);
    expect(service.calls).toEqual([]);
  });

  it("lets a person open a read from the address bar, and checks the origin itself rather than refusing every Origin", () => {
    expect(fluxNodeSessionOriginRefusal({ method: "GET", origin: null, fetchSite: "none", panelOrigin: PANEL })).toBeNull();
    expect(fluxNodeSessionOriginRefusal({ method: "GET", origin: null, fetchSite: null, panelOrigin: PANEL })).toBeNull();
    expect(fluxNodeSessionOriginRefusal({ method: "POST", origin: PANEL, fetchSite: null, panelOrigin: `${PANEL}/` })).toBeNull();
    expect(fluxNodeSessionOriginRefusal({ method: "POST", origin: null, fetchSite: "same-origin", panelOrigin: PANEL })).toBeNull();
  });

  it("serves a paired client's token as the person who approved it, and refuses one revoked or whose person is disabled", async () => {
    const answered = await mountFluxNodeRequest(call("/runs/run_1", { headers: { authorization: "Bearer pair-ana", origin: "chrome-extension://abc" } }), mounted.ports);
    expect(answered.status).toBe(200);
    expect(service.calls.at(-1)).toMatchObject({ method: "get", caller: { principal: "person", via: "paired_client", actorUserId: "user.ana", actorSessionId: "client-gateway:gateway-ana" } });
    mounted.state.revoked.add("pair-ana");
    await expectError(await mountFluxNodeRequest(call("/runs/run_1", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 401, "unauthenticated");
    await expectError(await mountFluxNodeRequest(call("/runs/run_1", { headers: { authorization: "Bearer pair-unknown" } }), mounted.ports), 401, "unauthenticated");
  });

  it("takes a bearer over a cookie the same call carries, so a token call never rides the panel's session", async () => {
    const answered = await mountFluxNodeRequest(call("/runs/run_1", { headers: { authorization: "Bearer pair-ana", cookie: COOKIE, origin: "chrome-extension://abc" } }), mounted.ports);
    expect(answered.status).toBe(200);
    expect(mounted.seen.at(-1)?.credential).toEqual({ kind: "paired-client", token: "pair-ana" });
  });

  it("serves an API key's session as its person, and refuses a wrong or revoked one", async () => {
    expect(fluxNodeCredentialOf({ authorization: `Bearer ${KEY}`, sessionId: null })).toEqual({ kind: "api-key", token: KEY });
    const listed = await mountFluxNodeRequest(call("/runs?limit=5", { headers: { authorization: `Bearer ${KEY}` } }), mounted.ports);
    expect(listed.status).toBe(200);
    expect(service.calls.at(-1)).toMatchObject({ method: "list", caller: { principal: "person", via: "api_key", actorUserId: "user.ana", actorSessionId: "api-key:key-ana" }, args: [{ limit: 5 }] });
    await expectError(await mountFluxNodeRequest(call("/runs", { headers: { authorization: `Bearer fxs1.${"w".repeat(43)}` } }), mounted.ports), 401, "unauthenticated");
    mounted.state.revoked.add(KEY);
    await expectError(await mountFluxNodeRequest(call("/runs", { headers: { authorization: `Bearer ${KEY}` } }), mounted.ports), 401, "unauthenticated");
  });

  it("never acts as the open-mode owner, whatever the credential", async () => {
    for (const headers of [{ cookie: COOKIE, "sec-fetch-site": "same-origin" }, { authorization: "Bearer pair-ana" }, { authorization: `Bearer ${KEY}` }]) {
      await mountFluxNodeRequest(call("/runs/run_1", { headers }), mounted.ports);
    }
    expect(service.calls.map((each) => each.caller.principal)).toEqual(["person", "person", "person"]);
  });
});

describe("what the server decides", () => {
  it("refuses a missing permission as forbidden and never reaches the service", async () => {
    mounted.state.missingPermission.add("runStop");
    await expectError(await mountFluxNodeRequest(call("/runs/run_1/stop", { method: "POST", body: {}, headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 403, "forbidden");
    expect(mounted.seen.at(-1)).toMatchObject({ endpoint: "runStop", method: "POST" });
    expect(service.calls).toEqual([]);
  });

  it("answers authority it could not check as 503, and a sign-in that lapsed before the call as unauthenticated, releasing what it held", async () => {
    mounted.state.unavailable = true;
    await expectError(await mountFluxNodeRequest(call("/runs", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 503, "internal");
    mounted.state.unavailable = false;
    mounted.state.lapseAfter = 0;
    await expectError(await mountFluxNodeRequest(call("/runs", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 401, "unauthenticated");
    expect(mounted.released).toEqual(["pair-ana"]);
    expect(service.calls).toEqual([]);
  });

  it("names the endpoint for the server's IAM table before checking anything about it, and answers an unknown path or a wrong method in the error shape", async () => {
    await expectError(await mountFluxNodeRequest(call("/nothing", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 404, "invalid_request");
    const wrong = await mountFluxNodeRequest(call("/runs/run_1/stop", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports);
    await expectError(wrong.clone(), 405, "invalid_request");
    expect(wrong.headers.get("allow")).toBe("POST");
    expect(mounted.seen).toEqual([]);
  });

  it("refuses a POST that is not JSON, which a cross-site form could send", async () => {
    const form = new Request(`${BASE}/runs`, { method: "POST", headers: { authorization: "Bearer pair-ana", "content-type": "application/x-www-form-urlencoded" }, body: "name=notes.today" });
    await expectError(await mountFluxNodeRequest(form, mounted.ports), 400, "invalid_request");
    expect(service.calls).toEqual([]);
    expect(mounted.released).toEqual(["pair-ana"]);
  });

  it("routes take over and hand back to the service's control, as the person", async () => {
    const taken = await mountFluxNodeRequest(call("/runs/run_1/control", { method: "POST", body: { action: "take_over" }, headers: { authorization: "Bearer pair-ana" } }), mounted.ports);
    expect(taken.status).toBe(200);
    expect(service.calls.at(-1)).toMatchObject({ method: "control", caller: { principal: "person", actorUserId: "user.ana" }, args: ["run_1", { action: "take_over" }] });
    expect(mounted.seen.at(-1)).toMatchObject({ endpoint: "runControl", method: "POST" });
    await expectError(await mountFluxNodeRequest(call("/runs/run_1/control", { method: "POST", body: { action: "steer" }, headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 400, "invalid_request");
    await expectError(await mountFluxNodeRequest(call("/runs/missing/control", { method: "POST", body: { action: "hand_back" }, headers: { authorization: "Bearer pair-ana" } }), mounted.ports), 404, "unknown_run");
  });
});

describe("the event stream", () => {
  it("streams the person's run, holds the selection until the stream ends, and ends after ended", async () => {
    service.push(fakeEvent(3, "ended"));
    const response = await mountFluxNodeRequest(call("/runs/run_1/events", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/u);
    const text = await response.text();
    const events = text.split("\n\n").filter((frame) => frame.startsWith("id:") || frame.includes("data:")).map((frame) => parseFluxNodeEventFrame(`${frame}\n\n`));
    expect(events.map((event) => (event.ok ? event.value.seq : -1))).toEqual([1, 2, 3]);
    expect(service.calls.at(-1)).toMatchObject({ method: "events", caller: { principal: "person", actorUserId: "user.ana" }, args: ["run_1", 0] });
    expect(mounted.released).toEqual(["pair-ana"]);
  });

  it("ends the stream once the person's authority lapses, and releases what it held", async () => {
    mounted.state.lapseAfter = 2;
    const response = await mountFluxNodeRequest(call("/runs/run_1/events", { headers: { authorization: "Bearer pair-ana" } }), mounted.ports);
    const text = await response.text();
    expect(text.match(/^id:/gmu)?.length ?? 0).toBe(1);
    expect(mounted.released).toEqual(["pair-ana"]);
    expect(service.signals.at(-1)?.aborted).toBe(true);
  });
});
