// Test support: a FluxNode run port whose events a test pushes, and which records every call.

import type { ChatResult, FluxNodeRunEventView, FluxNodeRunPort, FluxNodeRunResultView, FluxNodeRunView } from "../../ports/index.ts";

export const RESULT: FluxNodeRunResultView = {
  runId: "run-1",
  name: "chat.abc",
  flowId: "flow-1",
  status: "achieved",
  outputs: [{ name: "Lamp", price: 12 }, { name: "Desk", price: 90 }],
  verdict: { label: "confirmed", by: "judge" },
  path: "explored",
  cost: { calls: 4, tokens: 1200, usd: 0.07 },
  timings: { startedAt: 1_000, endedAt: 9_000, durationMs: 8_000 }
};

export type FakePort = FluxNodeRunPort & {
  calls: Array<[string, ...unknown[]]>;
  push(runId: string, event: FluxNodeRunEventView): void;
  end(runId: string): void;
  /** What `read` answers; nothing by default. */
  state: FluxNodeRunView | undefined;
  /** The run ids `start` hands out, in order. */
  nextRuns: string[];
  fail: Set<string>;
};

const ok = <T>(value: T): ChatResult<T> => ({ ok: true, value });

/** A port with a pushable event stream per run. */
export function fakePort(): FakePort {
  const queues = new Map<string, { items: FluxNodeRunEventView[]; closed: boolean; wake: (() => void) | undefined }>();
  const queue = (runId: string) => {
    let held = queues.get(runId);
    if (held === undefined) queues.set(runId, held = { items: [], closed: false, wake: undefined });
    return held;
  };
  const port: FakePort = {
    calls: [],
    state: undefined,
    nextRuns: ["run-2", "run-3"],
    fail: new Set(),
    push(runId, event) {
      const held = queue(runId);
      held.items.push(event);
      held.wake?.();
    },
    end(runId) {
      const held = queue(runId);
      held.closed = true;
      held.wake?.();
    },
    async start(request) {
      port.calls.push(["start", request]);
      return port.fail.has("start") ? { ok: false, sentence: "no" } : ok({ runId: port.nextRuns.shift() ?? "run-x", name: request.name ?? "chat.abc" });
    },
    events(runId, after) {
      port.calls.push(["events", runId, after]);
      const held = queue(runId);
      return {
        [Symbol.asyncIterator]() {
          return {
            async next(): Promise<IteratorResult<FluxNodeRunEventView>> {
              for (;;) {
                const next = held.items.find((event) => after === undefined || event.seq > after);
                if (next !== undefined) {
                  held.items.splice(held.items.indexOf(next), 1);
                  after = next.seq;
                  return { value: next, done: false };
                }
                if (held.closed) return { value: undefined, done: true };
                await new Promise<void>((resolve) => (held.wake = resolve));
              }
            }
          };
        }
      };
    },
    async answer(runId, eventId, answer, note) {
      port.calls.push(["answer", runId, eventId, answer, note]);
      return port.fail.has("answer") ? { ok: false, sentence: "no" } : ok(undefined);
    },
    async stop(runId) {
      port.calls.push(["stop", runId]);
      return ok(undefined);
    },
    async control(runId, action) {
      port.calls.push(["control", runId, action]);
      return ok(undefined);
    },
    async read(runId) {
      port.calls.push(["read", runId]);
      return port.state === undefined ? { ok: false, sentence: "no state" } : ok(port.state);
    }
  };
  return port;
}

export const event = {
  step: (seq: number, state: "started" | "succeeded" | "retrying" | "failed" | "skipped", label = "Open the shop", extra: object = {}): FluxNodeRunEventView => ({ runId: "run-1", seq, at: 1_000 + seq * 1_000, type: "step", flowId: "flow-1", stepId: "step-1", label, state, ...extra }) as FluxNodeRunEventView,
  ended: (seq: number, result: FluxNodeRunResultView = RESULT): FluxNodeRunEventView => ({ runId: result.runId, seq, at: 1_000 + seq * 1_000, type: "ended", result })
};

export const settle = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));
