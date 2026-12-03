// A follower whose stream keeps dropping keeps reconnecting until the run speaks again: no count of reconnects gives up (t1131).
import { formatFluxNodeEventFrame, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { followRun } from "../follow-run.ts";
import type { Transport } from "../transport.ts";

const step: FluxNodeRunEvent = { runId: "r", seq: 1, at: 1_000, type: "step", flowId: "f", stepId: "open", label: "Open the page", state: "started" };

function droppingTransport(drops: number): { transport: Transport; opened: () => number } {
  let opened = 0;
  const transport = {
    open: async () => {
      opened += 1;
      if (opened <= drops) throw new TypeError("fetch failed");
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(formatFluxNodeEventFrame(step)));
          controller.close();
        }
      });
      return new Response(body);
    }
  } as unknown as Transport;
  return { transport, opened: () => opened };
}

async function followAll(transport: Transport, signal?: AbortSignal): Promise<FluxNodeRunEvent[]> {
  const seen: FluxNodeRunEvent[] = [];
  for await (const event of followRun(transport, "runs/r/events", signal ? { signal } : {})) {
    seen.push(event);
    // The step is what the test waits for; the run itself would go on to `ended`.
    break;
  }
  return seen;
}

afterEach(() => vi.useRealTimers());

describe("followRun reconnecting", () => {
  it("reconnects past the old five-reconnect bound and reads the run's next event", async () => {
    vi.useFakeTimers();
    const { transport, opened } = droppingTransport(12);
    const following = followAll(transport);
    await vi.runAllTimersAsync();
    const seen = await following;
    expect(seen.map((event) => event.type)).toEqual(["step"]);
    expect(opened()).toBe(13);
  });

  it("stops when the caller's signal does, not by a count", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const { transport } = droppingTransport(Number.POSITIVE_INFINITY);
    const following = followAll(transport, controller.signal).then(() => "ended", () => "stopped");
    await vi.advanceTimersByTimeAsync(60_000);
    controller.abort();
    await vi.runAllTimersAsync();
    expect(await following).toBe("stopped");
  });
});

/** Hands the reader everything at once and ends its stream. */
function endWith(controller: ReadableStreamDefaultController<Uint8Array>, text: string): void {
  controller.enqueue(new TextEncoder().encode(text));
  controller.close();
}

describe("followRun resuming (t1131 finding 6)", () => {
  it("t1131 finding 6: a reconnect asks for the events after the last one seen, so none repeat and none are lost", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    const frame = (seq: number): string => formatFluxNodeEventFrame({ ...step, seq });
    let opened = 0;
    const transport = {
      open: async (path: string) => {
        asked.push(path);
        opened += 1;
        const frames = opened === 1 ? [frame(1), frame(2)] : opened === 2 ? [] : [frame(2), frame(3), frame(4)];
        return new Response(new ReadableStream<Uint8Array>({ start: (controller) => endWith(controller, frames.join("")) }));
      }
    } as unknown as Transport;
    const seen: number[] = [];
    const following = (async () => {
      for await (const event of followRun(transport, "runs/r/events")) {
        seen.push(event.seq);
        if (event.seq === 4) break;
      }
    })();
    await vi.runAllTimersAsync();
    await following;
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(asked[1]).toContain("=2");
  });
});
