// @fluxiq-test-group real-sql
// What a client sees of a FluxNode run is the same run, whichever way it reads it (t1114 phase C, brief p1b): a run
// started with the SDK's `startRun` is followed live, at the same time, through the HTTP API's own event stream (raw
// server-sent events over loopback) and through `@fluxiq/sdk`'s `follow`. Both deliver the same events in the same
// order: the live work's `activity` and `step` events, the offline engine's own `offline` events (never an `activity`
// or a `step`, so a client can always tell them from live work), then the cost and the ending. A later run of the same
// request replays the saved Flow with no model call and no offline work. The real API handler, the real SDK client and
// the real runner on the lending library with a scripted model (`./sdk-lane.ts`). No live model, no browser, no money.
//
// The lending library is not served through the client gateway, so its recordings carry no gateway trace, and Core
// binds no half of the state engine for it: there the offline engine says, after the draft, why it did not run. The
// second test binds the example domain's half (the offline engine's own fixture) so the engine does start on the
// run's recording; it cannot read a recording with no trace, so it says so as its ending, which is the run's cause.
import { parseFluxNodeEventFrame, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationStudioNativeNodeRuntime } from "../../../runtime/native-nodes/index.ts";
import { EXAMPLE_DOMAIN } from "../../../framework/automation-service/service/answer-first/offline-engine/tests/offline-fixture.ts";
import { complete } from "../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec } from "../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { sdkLane } from "./sdk-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
/** A FluxNode with typed outputs, no check and the judge off: nothing but the model's own decisions is asked of a model. */
const SPEC = findLoansSpec({ hasCheck: false, options: { judge: "off" } });

type Lane = Awaited<ReturnType<typeof sdkLane>>;

/** Every event of `runId` as the HTTP API streams it: the raw `text/event-stream`, read to its end and parsed frame by frame. */
async function overHttp(url: string, runId: string): Promise<FluxNodeRunEvent[]> {
  const response = await fetch(`${url}/api/fluxnode/v1/runs/${encodeURIComponent(runId)}/events`, { headers: { "fluxiq-client": "sdk" } });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/u);
  const events: FluxNodeRunEvent[] = [];
  for (const frame of (await response.text()).split("\n\n")) {
    if (!frame.includes("data:")) continue;
    const parsed = parseFluxNodeEventFrame(`${frame}\n\n`);
    if (!parsed.ok) throw new Error(`a frame the contract cannot read: ${frame}`);
    events.push(parsed.value);
  }
  return events;
}

/** Every event of `runId` as the SDK's `follow` yields it. */
async function throughSdk(lane: Lane, runId: string): Promise<FluxNodeRunEvent[]> {
  const events: FluxNodeRunEvent[] = [];
  for await (const event of lane.fluxiq.follow(runId)) events.push(event);
  return events;
}

/** Starts the run with the SDK and follows it both ways at once, while it runs. */
async function startAndFollow(lane: Lane, inputs: { title: string }) {
  const started = await lane.fluxiq.startRun({ spec: SPEC, inputs });
  const [http, sdk] = await Promise.all([overHttp(lane.url, started.runId), throughSdk(lane, started.runId)]);
  return { runId: started.runId, http, sdk };
}

/** The run's events as a client tells them apart: the kind of each, and for the offline engine its phase. */
const shape = (events: readonly FluxNodeRunEvent[]): string[] => events.map((event) => (event.type === "offline" ? `offline:${event.phase}` : event.type));

function expectOneRun(runId: string, http: readonly FluxNodeRunEvent[], sdk: readonly FluxNodeRunEvent[]): void {
  // The same events, in the same order, with the same fields, whichever way they were read.
  expect(sdk).toEqual(http);
  expect(http.every((event) => event.runId === runId)).toBe(true);
  expect(http.map((event) => event.seq)).toEqual(http.map((_, index) => index + 1));
  expect(http.at(-1)?.type).toBe("ended");
  expect(http.filter((event) => event.type === "ended")).toHaveLength(1);
}

describe("a FluxNode run's events over the HTTP API and through the SDK", () => {
  it("are one run: live work, then the offline engine's own marker, then the ending; a later run replays with no model call and no offline work", async () => {
    const lane = await sdkLane(cleanups);
    const model = lane.arm({ taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")] });
    const first = await startAndFollow(lane, { title: "Atlas" });
    expectOneRun(first.runId, first.http, first.sdk);
    const kinds = shape(first.http);
    // Live work first: activity and steps, the read among them.
    expect(kinds.slice(0, 2)).toEqual(["activity", "step"]);
    expect(first.http.some((event) => event.type === "step" && event.stepId === "core.run_node" && event.state === "succeeded")).toBe(true);
    // After the draft, the offline engine says in its own event why it did not run here; it is never an activity or a step.
    const offline = first.http.filter((event) => event.type === "offline");
    expect(offline).toEqual([expect.objectContaining({ phase: "ended", scope: "after_draft", note: expect.stringMatching(/no way to read its recordings/u) })]);
    const at = kinds.indexOf("offline:ended");
    const lastLive = kinds.lastIndexOf("step", at);
    expect(lastLive).toBeGreaterThan(0);
    expect(lastLive).toBeLessThan(at);
    // Then the run's own ending: the cost, then the result.
    expect(kinds.slice(-2)).toEqual(["cost", "ended"]);
    const ended = first.http.at(-1);
    if (ended?.type !== "ended") throw new Error("no ending");
    expect(ended.result).toMatchObject({ status: "achieved", path: "explored", outputs: { loans: [{ title: "Atlas of Rivers", due: "2030-01-01" }] }, offline: { ran: false } });
    // Model calls: the read, the declaration of its data and the completion; the result counts exactly those.
    expect(model.decisions()).toHaveLength(3);
    expect(model.judgeCalls()).toHaveLength(0);
    expect(ended.result.cost.calls).toBe(model.asked().length);
    expect(ended.result.cost.calls).toBe(3);
    expect(await lane.fluxiq.getRun(first.runId)).toMatchObject({ runId: first.runId, state: "achieved", result: { cost: { calls: 3 } } });

    const replaying = lane.arm();
    const again = await startAndFollow(lane, { title: "Clock" });
    expectOneRun(again.runId, again.http, again.sdk);
    expect(shape(again.http).filter((kind) => kind.startsWith("offline"))).toEqual([]);
    expect(shape(again.http).slice(-2)).toEqual(["cost", "ended"]);
    const replayed = again.http.at(-1);
    if (replayed?.type !== "ended") throw new Error("no ending");
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", flowId: ended.result.flowId, outputs: { loans: [{ title: "Clockmaking", due: "2030-01-03" }] }, cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(replaying.asked()).toHaveLength(0);
    expect(lane.engineFinds).toEqual(["Clock"]);
  });

  it("carry the offline engine's start and end, after the live work and before the ending, the same both ways", async () => {
    const lane = await sdkLane(cleanups);
    // The domain's half of the state engine, bound as a host binds it (the web domain's `bindTraceStateDomain`); the
    // service keeps its node runtime private, so the test reaches it the way the binding is stored.
    (lane.service as unknown as { slots: { nodes: AutomationStudioNativeNodeRuntime } }).slots.nodes.bindTraceStateDomain("library", EXAMPLE_DOMAIN);
    const model = lane.arm({ taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")] });
    const run = await startAndFollow(lane, { title: "Atlas" });
    expectOneRun(run.runId, run.http, run.sdk);
    const kinds = shape(run.http);
    const started = kinds.indexOf("offline:started");
    const ended = kinds.indexOf("offline:ended");
    expect(kinds.filter((kind) => kind.startsWith("offline"))).toEqual(["offline:started", "offline:ended"]);
    // Every live step of the exploration comes before the engine starts; nothing live comes between its start and end.
    expect(kinds.slice(0, started)).toEqual(expect.arrayContaining(["activity", "step"]));
    expect(run.http.slice(0, started).some((event) => event.type === "step" && event.stepId === "core.run_node" && event.state === "succeeded")).toBe(true);
    expect(ended).toBe(started + 1);
    expect(run.http[started]).toMatchObject({ type: "offline", phase: "started", scope: "after_draft" });
    // Recordings exist and the engine cannot run the Flow on them: the client is told the cause in the engine's own event.
    expect(run.http[ended]).toMatchObject({ type: "offline", phase: "ended", scope: "after_draft", note: expect.stringMatching(/could not run the Flow on 1 of its recordings/u) });
    expect(kinds.indexOf("ended")).toBeGreaterThan(ended);
    expect(kinds.slice(-2)).toEqual(["cost", "ended"]);
    // The model was asked for the exploration only: the read, the declaration and the completion; the engine asks nothing.
    expect(model.decisions()).toHaveLength(3);
    expect(model.asked()).toHaveLength(3);
  });
});
