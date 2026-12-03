// t1131 finding 6: aborting the program's signal ends the follow within a second even when the server is gone, the
// program is told on every wait that the server is unreachable, and no abort listener is left behind per reconnect.
import { type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SdkError } from "../../errors/index.ts";
import { listingsNode } from "../../tests/fake-engine/listings-node.ts";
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
