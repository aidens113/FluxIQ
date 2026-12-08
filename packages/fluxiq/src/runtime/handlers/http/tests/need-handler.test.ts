import type { Need } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it } from "vitest";
import type { AutomationStudioNeedHandlerContext, AutomationStudioPermissionNeed, AutomationStudioSolvableNeed } from "../../types.ts";
import {
  AutomationStudioHandOffs,
  automationStudioHandOffOutcomeListener,
  automationStudioHttpNeedHandler,
  automationStudioHttpNeedHandlerFactory,
  createGuardedHandOffSend,
  handOffSignatureHeader,
  verifyHandOffSignature,
  type AutomationStudioHttpNeedHandlerRegistration,
  type HandOffLookup
} from "../index.ts";
import { startEndpoint, startListener, type EndpointAnswer, type LocalServer, type ReceivedRequest } from "./local-endpoint.ts";

const SECRET = "test-only-signing-secret";
const servers: LocalServer[] = [];
const stores: AutomationStudioHandOffs[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const handOffs of stores.splice(0)) expect(handOffs.heldCount()).toBe(0);
});

const loopback: HandOffLookup = async () => [{ address: "127.0.0.1", family: 4 }];

const NEED: Need = {
  needId: "need-1",
  kind: "person_check",
  text: "Please confirm you are a person.",
  step: { label: "Open the order list" },
  where: "Orders",
  run: { runId: "run-1", fluxNodeRunId: null },
  liveView: "https://engine.example.test/cloud/browsers/env-1",
  deadlineAtMs: null,
  permission: null
};

async function endpoint(answer: (request: ReceivedRequest, index: number) => EndpointAnswer | Promise<EndpointAnswer>): Promise<LocalServer> {
  const server = await startEndpoint(answer);
  servers.push(server);
  return server;
}

async function setup(options: { deadlineMs?: number; kinds?: AutomationStudioHttpNeedHandlerRegistration["kinds"]; url?: string; profile?: "local" | "service"; lookup?: HandOffLookup; answer?: (request: ReceivedRequest, index: number) => EndpointAnswer | Promise<EndpointAnswer> } = {}) {
  const handOffs = new AutomationStudioHandOffs();
  stores.push(handOffs);
  const callbacks = await startListener(automationStudioHandOffOutcomeListener(handOffs));
  servers.push(callbacks);
  const hooks = options.answer ? await endpoint(options.answer) : undefined;
  const registration: AutomationStudioHttpNeedHandlerRegistration = {
    use: "http",
    kinds: options.kinds ?? ["person_check", "permission"],
    url: options.url ?? `${hooks?.base ?? "http://localhost:1"}/hook`,
    secretRef: "hooks-secret",
    deadlineMs: options.deadlineMs ?? 5000
  };
  const handler = automationStudioHttpNeedHandler("hooks", registration, {
    resolveSecret: async (ref) => (ref === "hooks-secret" ? SECRET : undefined),
    handOffs,
    callbackBase: `${callbacks.base}/`,
    fetch: createGuardedHandOffSend({ profile: options.profile ?? "local", lookup: options.lookup ?? loopback }),
    retryWaitsMs: [10, 10, 10]
  });
  const controller = new AbortController();
  const context: AutomationStudioNeedHandlerContext = { deadlineAtMs: Date.now() + registration.deadlineMs, signal: controller.signal, now: Date.now };
  return { handler, handOffs, hooks, callbacks, controller, context };
}

function solvable(need: Need = NEED): AutomationStudioSolvableNeed {
  return need as AutomationStudioSolvableNeed;
}

/** What the test endpoint does with Core's request: checks its signature, then answers. */
function signedBy(secret: string, request: ReceivedRequest): boolean {
  return verifyHandOffSignature(secret, request.headers["fluxiq-signature"] as string, request.body, Date.now());
}

/** The endpoint's signed callback, as a developer's service sends it. */
async function callBack(request: ReceivedRequest, outcome: object): Promise<Response> {
  const sent = JSON.parse(request.body) as { callback: { url: string; token: string } };
  const body = JSON.stringify(outcome);
  return await fetch(sent.callback.url, {
    method: "POST",
    headers: { authorization: `Bearer ${sent.callback.token}`, "fluxiq-signature": handOffSignatureHeader(SECRET, Math.floor(Date.now() / 1000), body), "content-type": "application/json" },
    body
  });
}

describe("automationStudioHttpNeedHandler", () => {
  it("sends a signed request carrying only the need, and a 200 resolved gets past it", async () => {
    const { handler, hooks, context } = await setup({ answer: (request) => (signedBy(SECRET, request) ? { status: 200, body: JSON.stringify({ outcome: "resolved", note: "Checked." }) } : { status: 401 }) });
    const leaky = { ...NEED, projectId: "project-secret", typedValue: "hunter2" } as Need;
    await expect(handler.handle?.(solvable(leaky), context)).resolves.toEqual({ outcome: "resolved", note: "Checked." });
    const request = hooks?.received[0] as ReceivedRequest;
    expect(request.method).toBe("POST");
    expect(request.headers["fluxiq-api-version"]).toBe("1");
    const body = JSON.parse(request.body) as Record<string, unknown> & { handOffId: string; need: Record<string, unknown> };
    expect(request.headers["idempotency-key"]).toBe(body.handOffId);
    expect(body).toMatchObject({ apiVersion: 1, untilMs: context.deadlineAtMs, callback: { url: expect.stringContaining(`/api/handlers/v1/hand-offs/${body.handOffId}/outcome`) } });
    expect(body.need).toEqual(NEED);
    expect(request.body).not.toContain("project-secret");
    expect(request.body).not.toContain("hunter2");
  });

  it("hands off, then the signed callback settles final as resolved", async () => {
    const { handler, hooks, context } = await setup({ answer: () => ({ status: 202, body: JSON.stringify({ outcome: "handed_off", untilMs: Date.now() + 60_000 }) }) });
    const outcome = await handler.handle?.(solvable(), context);
    expect(outcome).toMatchObject({ outcome: "handed_off", untilMs: context.deadlineAtMs });
    if (outcome?.outcome !== "handed_off") throw new Error("expected a hand-off");
    const request = hooks?.received[0] as ReceivedRequest;
    const settled = await callBack(request, { outcome: "resolved", note: "A person did it." });
    expect(settled.status).toBe(200);
    await expect(settled.json()).resolves.toEqual({ status: "settled" });
    await expect(outcome.final).resolves.toEqual({ outcome: "resolved", note: "A person did it." });
    const again = await callBack(request, { outcome: "declined" });
    expect(again.status).toBe(409);
    handler.cancel?.("need-1", "answered_elsewhere");
    expect((await callBack(request, { outcome: "resolved" })).status).toBe(410);
  });

  it("hands off and, when nobody calls back in time, final is declined deadline", async () => {
    const { handler, hooks, context } = await setup({ deadlineMs: 400, answer: () => ({ status: 200, body: JSON.stringify({ outcome: "handed_off" }) }) });
    const outcome = await handler.handle?.(solvable(), context);
    if (outcome?.outcome !== "handed_off") throw new Error("expected a hand-off");
    expect(outcome.untilMs).toBe(context.deadlineAtMs);
    await expect(outcome.final).resolves.toMatchObject({ outcome: "declined", reason: "deadline" });
    expect((await callBack(hooks?.received[0] as ReceivedRequest, { outcome: "resolved" })).status).toBe(410);
  });

  it("holds a hand-off only until the endpoint's own untilMs when that is sooner", async () => {
    const { handler, context } = await setup({ answer: () => ({ status: 202, body: JSON.stringify({ outcome: "handed_off", untilMs: Date.now() + 150 }) }) });
    const outcome = await handler.handle?.(solvable(), context);
    if (outcome?.outcome !== "handed_off") throw new Error("expected a hand-off");
    expect(outcome.untilMs).toBeLessThan(context.deadlineAtMs);
    await expect(outcome.final).resolves.toMatchObject({ reason: "deadline" });
  });

  it("retries a 5xx and reads the answer that follows", async () => {
    const { handler, hooks, context } = await setup({ answer: (_request, index) => (index < 2 ? { status: 503 } : { status: 200, body: JSON.stringify({ outcome: "resolved" }) }) });
    await expect(handler.handle?.(solvable(), context)).resolves.toEqual({ outcome: "resolved" });
    expect(hooks?.received).toHaveLength(3);
    const keys = new Set(hooks?.received.map((request) => request.headers["idempotency-key"]));
    expect(keys.size).toBe(1);
  });

  it("declines unavailable after the first attempt and three retries all fail", async () => {
    const { handler, hooks, context } = await setup({ answer: () => ({ status: 500 }) });
    await expect(handler.handle?.(solvable(), context)).resolves.toMatchObject({ outcome: "declined", reason: "unavailable" });
    expect(hooks?.received).toHaveLength(4);
  });

  it("declines a 4xx and an explicit decline", async () => {
    const refused = await setup({ answer: () => ({ status: 404 }) });
    await expect(refused.handler.handle?.(solvable(), refused.context)).resolves.toMatchObject({ outcome: "declined", reason: "error" });
    const declined = await setup({ answer: () => ({ status: 200, body: JSON.stringify({ outcome: "declined", reason: "unavailable" }) }) });
    await expect(declined.handler.handle?.(solvable(), declined.context)).resolves.toEqual({ outcome: "declined", reason: "unavailable" });
  });

  it("refuses a redirect without following it", async () => {
    const { handler, hooks, context } = await setup({ answer: () => ({ status: 307, headers: { location: "http://169.254.169.254/latest/meta-data" } }) });
    await expect(handler.handle?.(solvable(), context)).resolves.toMatchObject({ outcome: "declined", reason: "refused_by_guard" });
    expect(hooks?.received).toHaveLength(1);
  });

  it("on a hosted engine, refuses the metadata, private and link-local IPs before sending", async () => {
    for (const ip of ["169.254.169.254", "10.0.0.7", "fe80::1"]) {
      const lookup: HandOffLookup = async () => [{ address: ip, family: ip.includes(":") ? 6 : 4 }];
      const { handler, context } = await setup({ profile: "service", url: "https://hooks.example.test/need", lookup });
      await expect(handler.handle?.(solvable(), context)).resolves.toMatchObject({ outcome: "declined", reason: "refused_by_guard" });
    }
  });

  it("relays a permission question and never lets it resolve", async () => {
    const permissionNeed = { ...NEED, kind: "permission", permission: { sentence: "Send the message?", consequences: ["send"] } } as AutomationStudioPermissionNeed;
    const { handler, context } = await setup({ answer: () => ({ status: 200, body: JSON.stringify({ outcome: "resolved" }) }) });
    await expect(handler.relay?.(permissionNeed, context)).resolves.toMatchObject({ outcome: "declined", reason: "refused_by_guard" });
    const relayed = await setup({ answer: () => ({ status: 200, body: JSON.stringify({ outcome: "declined", reason: "relayed" }) }) });
    await expect(relayed.handler.relay?.(permissionNeed, relayed.context)).resolves.toEqual({ outcome: "declined", reason: "relayed" });
  });

  it("ends a hand-off when the turn's signal aborts", async () => {
    const { handler, controller, context } = await setup({ answer: () => ({ status: 202, body: JSON.stringify({ outcome: "handed_off" }) }) });
    const outcome = await handler.handle?.(solvable(), context);
    if (outcome?.outcome !== "handed_off") throw new Error("expected a hand-off");
    controller.abort();
    await expect(outcome.final).resolves.toMatchObject({ outcome: "declined", reason: "cancelled" });
  });

  it("declines unavailable when the signing secret is not stored", async () => {
    const handOffs = new AutomationStudioHandOffs();
    const handler = automationStudioHttpNeedHandler("hooks", { use: "http", kinds: ["person_check"], url: "https://hooks.example.test/", secretRef: "missing", deadlineMs: 1000 }, { resolveSecret: async () => undefined, handOffs, callbackBase: "https://engine.example.test" });
    const context: AutomationStudioNeedHandlerContext = { deadlineAtMs: Date.now() + 1000, signal: new AbortController().signal, now: Date.now };
    await expect(handler.handle?.(solvable(), context)).resolves.toMatchObject({ outcome: "declined", reason: "unavailable" });
    expect(handOffs.heldCount()).toBe(0);
  });
});

describe("automationStudioHttpNeedHandlerFactory", () => {
  it("builds a handler for an http registration", () => {
    const factory = automationStudioHttpNeedHandlerFactory({ resolveSecret: async () => SECRET, handOffs: new AutomationStudioHandOffs(), callbackBase: "https://engine.example.test" });
    const handler = factory("hooks", { use: "http", kinds: ["sign_in"], url: "https://hooks.example.test/", secretRef: "s", deadlineMs: 1000 });
    expect(handler).toMatchObject({ id: "hooks", kinds: ["sign_in"] });
  });
});
