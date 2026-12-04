// t1131 finding 6: aborting the program's signal ends the follow within a second even when the server is gone, the
// program is told on every wait that the server is unreachable, and no abort listener is left behind per reconnect.
import { fluxNodeNameToFlowPath, formatFluxNodeEventFrame, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SdkError } from "../../errors/index.ts";
import { listingsNode } from "../../tests/fake-engine/listings-node.ts";
import { answeringEvents } from "../answering-events.ts";
import { buildRunRequest } from "../build-run-request.ts";
import { executeRun } from "../execute-run.ts";
import { followRun } from "../follow-run.ts";
import type { Transport } from "../transport.ts";
import type { UnreachableNotice } from "../unreachable-notice.ts";

afterEach(() => vi.useRealTimers());

function deadServer(): { transport: Transport; opens: () => number; stops: () => number } {
  let opens = 0;
  let stops = 0;
  const transport = {
    json: async (call: { path: string }) => {
      if (call.path.includes("stop")) {
        stops += 1;
        throw new TypeError("fetch failed");
      }
      return { runId: "r1", eventsPath: "runs/r1/events", status: "running" };
    },
    open: async () => {
      opens += 1;
      throw new TypeError("fetch failed");
    }
  } as unknown as Transport;
  return { transport, opens: () => opens, stops: () => stops };
}

const node = listingsNode();
const request = buildRunRequest(node, { query: "lens hood", country: "UK", count: 3 }, {});

/**
 * A server whose run asks for a person and then waits. A stop is acknowledged and the run ends `stopped`; an answer
 * that reaches it is never acknowledged, the way a request hangs on a server that stopped reading.
 */
function waitingServer(): { transport: Transport; answers: () => { signal: AbortSignal | undefined }[]; stops: () => number } {
  const answers: { signal: AbortSignal | undefined }[] = [];
  let stops = 0;
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const send = (event: FluxNodeRunEvent): void => stream?.enqueue(new TextEncoder().encode(formatFluxNodeEventFrame(event)));
  const ended: FluxNodeRunEvent = {
    runId: "r1", seq: 2, at: 2_000, type: "ended",
    result: { runId: "r1", name: node.name, flowId: "flow_1", flowPath: fluxNodeNameToFlowPath(node.name), status: "stopped", verdict: { label: "unverified" }, path: "explored", cost: { calls: 0, tokens: 0, usd: 0 }, timings: { startedAt: 1_000, endedAt: 2_000, durationMs: 1_000 } }
  } as FluxNodeRunEvent;
  const transport = {
    json: async (call: { path: string; signal?: AbortSignal }) => {
      if (call.path.endsWith("/stop")) {
        stops += 1;
        send(ended);
        stream?.close();
        return { runId: "r1", status: "stopping" };
      }
      if (call.path.endsWith("/answers")) {
        answers.push({ signal: call.signal });
        return await new Promise(() => undefined);
      }
      return { runId: "r1", eventsPath: "runs/r1/events", status: "running" };
    },
    open: async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
        send({ runId: "r1", seq: 1, at: 1_000, type: "person_needed", eventId: "person_1", need: "confirm", reason: "Allow the order." } as FluxNodeRunEvent);
      }
    }))
  } as unknown as Transport;
  return { transport, answers: () => answers, stops: () => stops };
}

async function typesOf(events: AsyncIterable<FluxNodeRunEvent>): Promise<string[] | unknown> {
  const seen: string[] = [];
  try {
    for await (const event of events) seen.push(event.type);
    return seen;
  } catch (error) {
    return error;
  }
}

describe("executeRun abort while an answer is on its way (t1131 B-7)", () => {
  it("B-7: abort ends an answer the program is still working out, and the run's end is read", async () => {
    vi.useFakeTimers();
    const server = waitingServer();
    const controller = new AbortController();
    let asked = 0;
    const neverAnswers = (): Promise<never> => {
      asked += 1;
      return new Promise(() => undefined);
    };
    const outcome = typesOf(executeRun(server.transport, request, node, { signal: controller.signal, onPersonNeeded: neverAnswers }, undefined));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toBe(1);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await Promise.race([outcome, Promise.resolve("pending")])).toEqual(["person_needed", "ended"]);
    expect(server.stops()).toBe(1);
    expect(server.answers()).toEqual([]);
  });

  it("B-7: abort ends an answer the engine never acknowledged, gives up its request, and the run's end is read", async () => {
    vi.useFakeTimers();
    const server = waitingServer();
    const controller = new AbortController();
    const outcome = typesOf(executeRun(server.transport, request, node, { signal: controller.signal, onPersonNeeded: async () => "done" as const }, undefined));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.answers()).toHaveLength(1);
    expect(server.answers()[0]!.signal?.aborted).toBe(false);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await Promise.race([outcome, Promise.resolve("pending")])).toEqual(["person_needed", "ended"]);
    expect(server.answers()[0]!.signal?.aborted).toBe(true);
    expect(server.stops()).toBe(1);
  });

  it("B-7: an event that arrives after the abort is not handed to the program", async () => {
    vi.useFakeTimers();
    const server = waitingServer();
    const controller = new AbortController();
    controller.abort();
    let asked = 0;
    const events: FluxNodeRunEvent[] = [{ runId: "r1", seq: 1, at: 1_000, type: "person_needed", eventId: "person_1", need: "confirm", reason: "Allow the order." } as FluxNodeRunEvent];
    const source = (async function* () { yield* events; })();
    const noAnswer = async (): Promise<undefined> => {
      asked += 1;
      return undefined;
    };
    const seen = await typesOf(answeringEvents(server.transport, "r1", source, { answer: noAnswer, signal: controller.signal }));
    expect(seen).toEqual(["person_needed"]);
    expect(asked).toBe(0);
  });

  it("B-7: a failed answer is still thrown while the program has not aborted", async () => {
    const controller = new AbortController();
    const failing = { json: async () => { throw new TypeError("fetch failed"); } } as unknown as Transport;
    const source = (async function* () { yield { runId: "r1", seq: 1, at: 1_000, type: "person_needed", eventId: "person_1", need: "confirm", reason: "Allow the order." } as FluxNodeRunEvent; })();
    const seen = await typesOf(answeringEvents(failing, "r1", source, { answer: async (event) => ({ type: "person_answer", eventId: (event as { eventId: string }).eventId, outcome: "done" }), signal: controller.signal }));
    expect(seen).toBeInstanceOf(TypeError);
  });
});

describe("executeRun abort (t1131 finding 6)", () => {
  it("t1131 finding 6: abort ends the follow within a second against an unreachable server, and the stop was sent", async () => {
    vi.useFakeTimers();
    const server = deadServer();
    const controller = new AbortController();
    const notices: UnreachableNotice[] = [];
    const outcome = (async (): Promise<unknown> => {
      try {
        for await (const event of executeRun(server.transport, request, node, { signal: controller.signal, onUnreachable: (notice) => notices.push(notice) }, undefined)) void (event as FluxNodeRunEvent);
        return "ended";
      } catch (error) {
        return error;
      }
    })();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(notices.length).toBeGreaterThan(3);
    const before = Date.now();
    controller.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await outcome;
    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).code).toBe("aborted");
    expect(Date.now() - before).toBeLessThanOrEqual(1_000);
    expect(server.stops()).toBe(1);
  });

  it("t1131 finding 6: every wait tells the program how long the server has been unreachable and when the next try is", async () => {
    vi.useFakeTimers();
    const { transport } = deadServer();
    const controller = new AbortController();
    const notices: UnreachableNotice[] = [];
    const following = (async () => {
      try {
        for await (const event of followRun(transport, "runs/r1/events", { signal: controller.signal, onUnreachable: (notice) => notices.push(notice) })) void event;
      } catch {
        /* stopped */
      }
    })();
    await vi.advanceTimersByTimeAsync(200_000);
    controller.abort();
    await following;
    expect(notices.map((notice) => notice.failures)).toEqual(notices.map((_, index) => index + 1));
    expect(notices[0]?.nextTryMs).toBe(150);
    expect(notices.at(-1)?.nextTryMs).toBe(5_000);
    for (let index = 1; index < notices.length; index += 1) expect(notices[index]!.unreachableMs).toBeGreaterThan(notices[index - 1]!.unreachableMs);
  });

  it("t1131 finding 6: reconnecting adds no abort listener that outlives its wait", async () => {
    vi.useFakeTimers();
    const { transport } = deadServer();
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    const following = (async () => {
      try {
        for await (const event of followRun(transport, "runs/r1/events", { signal: controller.signal })) void event;
      } catch {
        /* stopped */
      }
    })();
    await vi.advanceTimersByTimeAsync(60_000);
    controller.abort();
    await following;
    const open = added.mock.calls.length - removed.mock.calls.length;
    expect(added.mock.calls.length).toBeGreaterThan(10);
    expect(open).toBeLessThanOrEqual(1);
  });
});
