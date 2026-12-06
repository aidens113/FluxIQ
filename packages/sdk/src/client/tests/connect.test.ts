// The browser-safe `FluxIQ.connect` (I-8): each credential type, the local engine in open mode, and hosted,
// self-hosted and cloud addresses all reached the same way; then every FluxNode route as it leaves the SDK.
import { FLUXNODE_FLOW_EXPORT_FORMAT, type FluxNodeFlowExport } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { SdkError } from "../../errors/index.ts";
import { generateKeyPair } from "../../keys/index.ts";
import { listingsNode } from "../../tests/fake-engine/listings-node.ts";
import { recordingFetch, type RecordedCall } from "../../tests/fake-engine/recording-fetch.ts";
import { FluxIQ } from "../index.ts";
import type { FluxIQConnectOptions } from "../../connection/index.ts";

async function firstCall(options: FluxIQConnectOptions): Promise<RecordedCall> {
  const recorder = recordingFetch();
  const fluxiq = await FluxIQ.connect({ ...options, fetch: recorder.fetch });
  expect(recorder.calls).toEqual([]);
  await fluxiq.getRun("run_1");
  expect(recorder.calls).toHaveLength(1);
  return recorder.calls[0] as RecordedCall;
}

async function refusal(options: Record<string, unknown>): Promise<SdkError> {
  const recorder = recordingFetch();
  const error = await FluxIQ.connect({ ...(options as FluxIQConnectOptions), fetch: recorder.fetch }).catch((caught: unknown) => caught);
  expect(recorder.calls).toEqual([]);
  expect(error).toBeInstanceOf(SdkError);
  return error as SdkError;
}

describe("FluxIQ.connect (browser-safe)", () => {
  it("reaches the local engine in open mode when given nothing", async () => {
    const call = await firstCall({});
    expect(call.url).toBe("http://127.0.0.1:3000/api/fluxnode/v1/runs/run_1");
    expect(call.headers).toEqual({ accept: "application/json", "fluxiq-client": "sdk" });
    expect(call.credentials).toBeUndefined();
  });

  it("sends an api-key as a bearer key to a hosted address, using only its origin", async () => {
    const call = await firstCall({ url: "https://getfluxiq.com/some/page?x=1", credential: { type: "api-key", key: "fxk_live.0123456789abcdef" } });
    expect(call.url).toBe("https://getfluxiq.com/api/fluxnode/v1/runs/run_1");
    expect(call.headers).toEqual({ accept: "application/json", "fluxiq-client": "sdk", authorization: "Bearer fxk_live.0123456789abcdef" });
    expect(call.credentials).toBeUndefined();
  });

  it("sends a paired client's token as a bearer token to a self-hosted address", async () => {
    const call = await firstCall({ url: "https://fluxiq.example.org:8443", credential: { type: "paired-client", token: "pair_abc.def" } });
    expect(call.url).toBe("https://fluxiq.example.org:8443/api/fluxnode/v1/runs/run_1");
    expect(call.headers).toEqual({ accept: "application/json", "fluxiq-client": "sdk", authorization: "Bearer pair_abc.def" });
  });

  it("sends the panel session as the browser's cookie, with no token, to a cloud address", async () => {
    const call = await firstCall({ url: "https://cloud.example.net", credential: { type: "panel-session" } });
    expect(call.url).toBe("https://cloud.example.net/api/fluxnode/v1/runs/run_1");
    expect(call.headers).toEqual({ accept: "application/json", "fluxiq-client": "sdk" });
    expect(call.credentials).toBe("include");
  });

  it("takes a local panel on http loopback", async () => {
    const call = await firstCall({ url: "http://localhost:3100", credential: { type: "panel-session" } });
    expect(call.url).toBe("http://localhost:3100/api/fluxnode/v1/runs/run_1");
    expect(call.credentials).toBe("include");
  });

  it("takes plain http to another machine only with allowUnencryptedConnection, and never with an api key", async () => {
    const paired = { type: "paired-client", token: "pair_1" } as const;
    const lan = "http://192.168.1.10:3000";
    expect((await refusal({ url: lan, credential: paired })).issues.map((issue) => issue.code)).toEqual(["connection.url"]);
    expect((await refusal({ url: lan, credential: paired, allowUnencryptedConnection: false })).issues.map((issue) => issue.code)).toEqual(["connection.url"]);
    const call = await firstCall({ url: `${lan}/some/page`, credential: paired, allowUnencryptedConnection: true });
    expect(call.url).toBe("http://192.168.1.10:3000/api/fluxnode/v1/runs/run_1");
    expect(call.headers.authorization).toBe("Bearer pair_1");
    const withKey = await refusal({ url: lan, credential: { type: "api-key", key: "fxk_live.0123456789abcdef" }, allowUnencryptedConnection: true });
    expect(withKey.code).toBe("connection");
    expect(withKey.message).toMatch(/never allowed with an API key/u);
  });

  it("leaves https and loopback as they were when allowUnencryptedConnection is given, and still refuses bad addresses", async () => {
    expect((await firstCall({ url: "https://getfluxiq.com", allowUnencryptedConnection: true })).url).toBe("https://getfluxiq.com/api/fluxnode/v1/runs/run_1");
    expect((await firstCall({ url: "http://localhost:3100", allowUnencryptedConnection: true })).url).toBe("http://localhost:3100/api/fluxnode/v1/runs/run_1");
    const key = { type: "api-key", key: "fxk_live.0123456789abcdef" } as const;
    expect((await firstCall({ url: "https://getfluxiq.com", credential: key, allowUnencryptedConnection: true })).headers.authorization).toBe("Bearer fxk_live.0123456789abcdef");
    expect((await refusal({ url: "http://user:pw@192.168.1.10:3000", allowUnencryptedConnection: true })).issues.map((issue) => issue.code)).toEqual(["connection.url"]);
    expect((await refusal({ url: "ftp://192.168.1.10", allowUnencryptedConnection: true })).issues.map((issue) => issue.code)).toEqual(["connection.url"]);
  });

  it("refuses a signing key, which must never leave the program, before any request", async () => {
    const pem = generateKeyPair().privateKeyPem;
    expect((await refusal({ credential: { type: "api-key", key: pem } })).code).toBe("key_unreadable");
    expect((await refusal({ credential: { type: "api-key", key: "fxkey1.AAAA" } })).code).toBe("key_unreadable");
  });

  it("refuses plain http off this computer, a bad credential, and the Node conveniences", async () => {
    const lan = await refusal({ url: "http://192.168.1.10:3000", credential: { type: "paired-client", token: "t" } });
    expect(lan.code).toBe("connection");
    expect(lan.issues.map((issue) => issue.code)).toEqual(["connection.url"]);
    expect((await refusal({ credential: { type: "paired-client", token: "has space" } })).issues.map((issue) => issue.code)).toEqual(["connection.token_form"]);
    const node = await refusal({ apiKey: "fxk_live.x" });
    expect(node.message).toMatch(/apiKey/u);
    expect(node.hint).toMatch(/Node conveniences/u);
    expect((await refusal({ settings: { recordings: "no" } })).code).toBe("connection");
    const access = await refusal({ settings: { permissions: { askAtStart: "always" } } });
    expect(access.code).toBe("connection");
    expect(access.message).toContain("permissions.askAtStart");
    expect(access.message.toLowerCase()).toContain("client");
    expect(access.message).toMatch(/server's settings file or the panel/u);
    expect(access.issues[0]?.code).toBe("settings.not_at_layer");
  });
});

describe("FluxIQ routes", () => {
  async function connected(settings?: FluxIQConnectOptions["settings"]) {
    const recorder = recordingFetch();
    const options: FluxIQConnectOptions = { url: "https://getfluxiq.com", credential: { type: "paired-client", token: "pair_1" }, fetch: recorder.fetch };
    if (settings !== undefined) options.settings = settings;
    return { fluxiq: await FluxIQ.connect(options), calls: recorder.calls };
  }

  const route = (call: RecordedCall | undefined): string => `${call?.method} ${new URL(call?.url ?? "http://x/").pathname}${new URL(call?.url ?? "http://x/").search}`;

  it("starts, follows, answers, controls, stops, reads, lists and carries on a run", async () => {
    const { fluxiq, calls } = await connected();
    const state = await fluxiq.startRun({ spec: listingsNode().spec, inputs: { query: "lens hood", country: "UK", count: 3 } });
    expect(state.runId).toBe("run_1");
    const events = [];
    for await (const event of fluxiq.follow("run_1")) events.push(event.type);
    expect(events).toEqual(["step", "ended"]);
    await fluxiq.answer("run_1", { type: "person_answer", eventId: "ask_1", outcome: "done" });
    await fluxiq.control("run_1", "take_over");
    await fluxiq.control("run_1", "hand_back");
    await fluxiq.stop("run_1");
    await fluxiq.getRun("run_1");
    await fluxiq.listRuns({ limit: 5 });
    await fluxiq.startRun({ resumeHandle: "resume-run_1-handle", addBudgetUsd: 0.25 });
    expect(calls.map(route)).toEqual([
      "POST /api/fluxnode/v1/runs",
      "GET /api/fluxnode/v1/runs/run_1/events?after=0",
      "POST /api/fluxnode/v1/runs/run_1/answers",
      "POST /api/fluxnode/v1/runs/run_1/control",
      "POST /api/fluxnode/v1/runs/run_1/control",
      "POST /api/fluxnode/v1/runs/run_1/stop",
      "GET /api/fluxnode/v1/runs/run_1",
      "GET /api/fluxnode/v1/runs?limit=5",
      "POST /api/fluxnode/v1/runs"
    ]);
    expect(calls[2]?.body).toEqual({ type: "person_answer", eventId: "ask_1", outcome: "done" });
    expect(calls[3]?.body).toEqual({ action: "take_over" });
    expect(calls[4]?.body).toEqual({ action: "hand_back" });
    expect(calls[8]?.body).toEqual({ resumeHandle: "resume-run_1-handle", addBudgetUsd: 0.25 });
    expect(calls.every((call) => call.headers.authorization === "Bearer pair_1")).toBe(true);
  });

  it("reads a run's evidence and imports an exported Flow", async () => {
    const { fluxiq, calls } = await connected();
    const evidence = await fluxiq.getRunEvidence("run_1");
    expect(evidence).toMatchObject({ runId: "run_1", attempts: [], gaps: [] });
    const flow: FluxNodeFlowExport = { format: FLUXNODE_FLOW_EXPORT_FORMAT, formatVersion: 1, name: "market.cheapest-listings", specHash: "a".repeat(64), flowId: "flow_1", flowPath: "nodes/market/cheapest-listings", flowVersion: 1, pinned: false, exportedAt: 5, flow: {} };
    expect(await fluxiq.importFlow(flow, { name: "market.copy", home: "p_2" })).toMatchObject({ name: "market.copy", projectId: "p_2", created: true });
    await fluxiq.importFlow(flow, { replace: true });
    expect(calls.map(route)).toEqual(["GET /api/fluxnode/v1/runs/run_1/evidence", "POST /api/fluxnode/v1/flows/import", "POST /api/fluxnode/v1/flows/import"]);
    expect(calls[1]?.body).toEqual({ flow, name: "market.copy", home: { projectId: "p_2" }, replace: false });
    expect(calls[2]?.body).toEqual({ flow, replace: true });
  });

  it("exports an existing Flow of a project by its id, as the document an import takes", async () => {
    const { fluxiq, calls } = await connected();
    expect(await fluxiq.exportFlow({ flowId: "flow_1", home: "p_2" })).toMatchObject({ format: FLUXNODE_FLOW_EXPORT_FORMAT, flowId: "flow_1" });
    await fluxiq.exportFlow({ flowId: "flow_1", home: "p_2", start: "app://inbox" });
    await fluxiq.exportFlow("market.cheapest-listings", { home: "p_2" });
    expect(calls.map(route)).toEqual(["POST /api/fluxnode/v1/flows/export", "POST /api/fluxnode/v1/flows/export", "POST /api/fluxnode/v1/fluxnodes/market.cheapest-listings/export"]);
    expect(calls[0]?.body).toEqual({ flowId: "flow_1", home: { projectId: "p_2" } });
    expect(calls[1]?.body).toEqual({ flowId: "flow_1", home: { projectId: "p_2" }, start: "app://inbox" });
    expect(calls[2]?.body).toEqual({ pin: false, home: { projectId: "p_2" } });
  });

  it("takes a run's context in run and stream, with the connection's settings beside it, and keeps a resume's own", async () => {
    const { fluxiq, calls } = await connected({ offlineEngine: true });
    const context = { home: { projectId: "p_2" }, conversationId: "conv_1", taskIdentity: "words" as const };
    expect((await fluxiq.run(listingsNode(), { query: "lens hood", country: "UK", count: 0 }, { context })).status).toBe("achieved");
    for await (const event of fluxiq.stream(listingsNode(), { query: "lens hood", country: "UK", count: 0 }, { context: { home: { projectId: "p_3" } } })) void event;
    expect(calls.filter((call) => call.method === "POST" && new URL(call.url).pathname.endsWith("/runs")).map((call) => (call.body as { context?: unknown }).context)).toEqual([
      { ...context, clientSettings: { offlineEngine: true } }, { home: { projectId: "p_3" }, clientSettings: { offlineEngine: true } }
    ]);
    const untyped = fluxiq as unknown as { resume(node: unknown, handle: string, options: unknown): Promise<unknown> };
    await expect(untyped.resume(listingsNode(), "resume-run_1-handle", { context })).rejects.toMatchObject({ code: "run_request.context_on_resume" });
  });

  it("follows a run started elsewhere, answering only what it has a handler for", async () => {
    const { fluxiq, calls } = await connected();
    const read: string[] = [];
    for await (const event of fluxiq.follow("run_asking")) read.push(event.type);
    expect(read).toEqual(["person_needed", "check_needed", "transform_needed", "transform_needed", "ended"]);
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);

    const seen: string[] = [];
    for await (const event of fluxiq.follow("run_asking", { node: listingsNode(), onPersonNeeded: () => "done", transforms: { double: (rows) => rows.map((row) => ({ n: Number(row.n) * 2 })) }, onEvent: (event) => seen.push(event.type) })) void event;
    expect(seen).toEqual(read);
    expect(calls.filter((call) => call.method === "POST").map((call) => [new URL(call.url).pathname, call.body])).toEqual([
      ["/api/fluxnode/v1/runs/run_asking/answers", { type: "person_answer", eventId: "ask_1", outcome: "done" }],
      ["/api/fluxnode/v1/runs/run_asking/answers", { type: "check_answer", eventId: "check_1", pass: true }],
      ["/api/fluxnode/v1/runs/run_asking/answers", { type: "transform_answer", eventId: "tf_1", records: [{ n: 4 }] }]
    ]);
  });

  it("runs an existing Flow of a project by its id, with a start for a Flow whose task keeps none", async () => {
    const { fluxiq, calls } = await connected();
    expect((await fluxiq.startFlowRun("flow_1", "p_2")).runId).toBe("run_1");
    await fluxiq.startFlowRun("flow_1", "p_2", { start: "app://inbox", context: { conversationId: "conv_1" }, idempotencyKey: "press-1" });
    expect(calls.map(route)).toEqual(["POST /api/fluxnode/v1/runs", "POST /api/fluxnode/v1/runs"]);
    expect(calls[0]?.body).toEqual({ flow: { flowId: "flow_1" }, context: { home: { projectId: "p_2" } } });
    expect(calls[1]?.body).toEqual({ flow: { flowId: "flow_1", start: "app://inbox" }, context: { conversationId: "conv_1", home: { projectId: "p_2" } }, idempotencyKey: "press-1" });
  });

  it("refuses a control action or an answer the contracts do not describe, before any request", async () => {
    const { fluxiq, calls } = await connected();
    // What a JavaScript caller, with no types to stop it, can pass.
    const untyped: { control(runId: string, action: string): Promise<void>; answer(runId: string, answer: unknown): Promise<void> } = fluxiq;
    await expect(untyped.control("run_1", "pause")).rejects.toMatchObject({ code: "invalid_inputs" });
    await expect(untyped.answer("run_1", { type: "check_answer", eventId: "c1", pass: false })).rejects.toMatchObject({ code: "invalid_inputs" });
    expect(calls).toEqual([]);
  });

  it("sends the connection's settings with every run as context.clientSettings, a run's own winning field by field", async () => {
    const { fluxiq, calls } = await connected({ recordings: true, offlineEngine: false });
    const spec = listingsNode().spec;
    const inputs = { query: "lens hood", country: "UK", count: 3 };
    await fluxiq.startRun({ spec, inputs });
    await fluxiq.startRun({ spec, inputs, context: { conversationId: "conv_1", clientSettings: { offlineEngine: true } } });
    await fluxiq.startRun({ resumeHandle: "resume-run_1-handle", addBudgetUsd: 1 });
    expect((calls[0]?.body as { context?: unknown }).context).toEqual({ clientSettings: { recordings: true, offlineEngine: false } });
    expect((calls[1]?.body as { context?: unknown }).context).toEqual({ conversationId: "conv_1", clientSettings: { recordings: true, offlineEngine: true } });
    expect((calls[2]?.body as { context?: unknown }).context).toEqual({ clientSettings: { recordings: true, offlineEngine: false } });
  });

  it("sends no context when the connection has no settings", async () => {
    const { fluxiq, calls } = await connected();
    await fluxiq.startRun({ spec: listingsNode().spec, inputs: { query: "q", country: "UK", count: 1 } });
    expect(calls[0]?.body).not.toHaveProperty("context");
  });

  it("runs a node end to end, carrying the settings on its start", async () => {
    const { fluxiq, calls } = await connected({ recordings: false, budgetUsd: 0.5, deadlines: { llmCallMs: 25_000 }, startingHumanness: 20 });
    const run = await fluxiq.run(listingsNode(), { query: "lens hood", country: "UK", count: 0 });
    expect(run.status).toBe("achieved");
    expect((calls[0]?.body as { context?: unknown }).context).toEqual({ clientSettings: { recordings: false, budgetUsd: 0.5, deadlines: { llmCallMs: 25_000 }, startingHumanness: 20 } });
  });
});
