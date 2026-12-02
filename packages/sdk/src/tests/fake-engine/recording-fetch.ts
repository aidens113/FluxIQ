// A fetch that records every call exactly as it leaves the SDK (address, method,
// headers, cookie mode, body) and answers each FluxNode route with a valid body, so a
// test can prove what each connection kind puts on the wire without a server.

import { FLUXNODE_API_BASE_PATH, formatFluxNodeEventFrame } from "@fluxiq/contracts/fluxnode";
import { FakeRun } from "./fake-run.ts";

export type RecordedCall = { url: string; method: string; headers: Record<string, string>; credentials: RequestCredentials | undefined; body: unknown };

const RUN_ID = "run_1";
const ASKING_ID = "run_asking";
const NAME = "market.cheapest-listings";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function runningState(): unknown {
  return { runId: RUN_ID, name: NAME, state: "running", startedAt: 1, eventsPath: `${FLUXNODE_API_BASE_PATH}/runs/${RUN_ID}/events`, cost: { calls: 0, tokens: 0, usd: 0 } };
}

function eventStream(): Response {
  const run = new FakeRun(RUN_ID, NAME, {});
  run.emit({ type: "step", flowId: "flow_1", stepId: "start", label: "Starting", state: "started" });
  run.end({ status: "achieved", outputs: { listings: [] } });
  const text = run.events.map((event) => formatFluxNodeEventFrame(event)).join("");
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** A run that waits for this process three ways: a person, a check, and a transform the program may or may not have. */
function askingStream(): Response {
  const run = new FakeRun(ASKING_ID, NAME, {});
  run.emit({ type: "person_needed", eventId: "ask_1", need: "confirm", reason: "Allow the order." });
  run.emit({ type: "check_needed", eventId: "check_1", outputs: { listings: [] }, inputs: { query: "lens hood", country: "UK", count: 0 } });
  run.emit({ type: "transform_needed", eventId: "tf_1", stepId: "shape", callback: "double", records: [{ n: 2 }] });
  run.emit({ type: "transform_needed", eventId: "tf_2", stepId: "shape", callback: "unknown", records: [] });
  run.end({ status: "achieved", outputs: { listings: [] } });
  const text = run.events.map((event) => formatFluxNodeEventFrame(event)).join("");
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { "content-type": "text/event-stream" } });
}

function answer(method: string, path: string): Response {
  const runs = `${FLUXNODE_API_BASE_PATH}/runs`;
  if (path === runs) return method === "POST" ? json(runningState()) : json({ runs: [] });
  if (path === `${runs}/${RUN_ID}`) return json(runningState());
  if (path === `${runs}/${RUN_ID}/events`) return eventStream();
  if (path === `${runs}/${ASKING_ID}/events`) return askingStream();
  if (path === `${runs}/${ASKING_ID}/answers`) return json({ accepted: true });
  if (path === `${runs}/${RUN_ID}/answers`) return json({ accepted: true });
  if (path === `${runs}/${RUN_ID}/stop`) return json(runningState());
  if (path === `${runs}/${RUN_ID}/control`) return new Response(null, { status: 204 });
  if (path === `${runs}/${RUN_ID}/evidence`) return json({ runId: RUN_ID, name: NAME, state: "running", startedAt: 1, cost: { calls: 0, tokens: 0, usd: 0 }, events: [], attempts: [], gaps: [] });
  if (path === `${FLUXNODE_API_BASE_PATH}/flows/export` || path === `${FLUXNODE_API_BASE_PATH}/fluxnodes/${NAME}/export`) return json({ format: "fluxiq.fluxnode-flow", formatVersion: 1, name: "chat.notes", specHash: "a".repeat(64), flowId: "flow_1", flowPath: "nodes/chat/notes", flowVersion: 1, pinned: false, exportedAt: 5, stepsDigest: "b".repeat(64), flow: { artifact: {} } });
  if (path === `${FLUXNODE_API_BASE_PATH}/flows/import`) return json({ name: "market.copy", specHash: "a".repeat(64), projectId: "p_2", flowId: "flow_2", flowPath: "nodes/market/copy", stepsDigest: "b".repeat(64), created: true });
  return json({ error: { code: "invalid_request", message: "Unknown endpoint." } }, 404);
}

/** The recording fetch and the calls it has seen, in order. */
export function recordingFetch(): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const method = init?.method ?? "GET";
    calls.push({ url: url.href, method, headers, credentials: init?.credentials, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    return answer(method, url.pathname);
  };
  return { fetch: fetcher, calls };
}
