import { FLUXNODE_EVENT_STREAM, formatFluxNodeEventFrame, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";

export type FluxNodeEventStreamInput = {
  events: AsyncIterable<FluxNodeRunEvent>;
  /** Aborted when the stream ends for any reason, which ends the service's iteration (never the run). */
  controller: AbortController;
  keepAliveMs: number;
  /** The request's own signal: the client went away. */
  signal?: AbortSignal | undefined;
  /** Asked before each event is written; false ends the stream (the caller's authority lapsed). */
  stillAllowed?: (() => Promise<boolean>) | undefined;
  /** Called once, when the stream has ended and the iteration has been returned. */
  onEnd?: (() => void) | undefined;
};

const encoder = new TextEncoder();

/**
 * A run's events as a web-standard server-sent event response: each event as a frame,
 * ending after `ended`, when the client goes away, or when `stillAllowed` says no. A quiet
 * stream sends a comment every `keepAliveMs` so proxies and clients keep it open.
 */
export function fluxNodeEventStreamResponse(input: FluxNodeEventStreamInput): Response {
  const { controller } = input;
  const abort = (): void => controller.abort();
  input.signal?.addEventListener("abort", abort, { once: true });
  if (input.signal?.aborted) abort();
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      const send = (text: string): void => {
        if (!closed) stream.enqueue(encoder.encode(text));
      };
      const timer = setInterval(() => send(": keep-alive\n\n"), input.keepAliveMs);
      if (typeof timer === "object" && "unref" in timer) timer.unref();
      const iterator = input.events[Symbol.asyncIterator]();
      const pump = async (): Promise<void> => {
        while (!controller.signal.aborted) {
          const step = await iterator.next();
          if (step.done || controller.signal.aborted) return;
          if (input.stillAllowed && !(await input.stillAllowed())) return;
          send(formatFluxNodeEventFrame(step.value));
          if (step.value.type === "ended") return;
        }
      };
      const finish = async (): Promise<void> => {
        clearInterval(timer);
        input.signal?.removeEventListener("abort", abort);
        controller.abort();
        try {
          await iterator.return?.();
        } finally {
          // A client that cancelled has closed it already (`cancel` sets `closed`).
          if (!closed) {
            closed = true;
            stream.close();
          }
          input.onEnd?.();
        }
      };
      void pump().finally(finish).catch((error: unknown) => {
        // The stream ends either way; only the error's kind is logged, never what the run carried.
        console.error("[FluxIQ] A FluxNode event stream ended on an error:", error instanceof Error ? error.name : "non_error");
      });
    },
    cancel() {
      closed = true;
      controller.abort();
    }
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": FLUXNODE_EVENT_STREAM.contentType, "cache-control": "no-store", "x-accel-buffering": "no" }
  });
}
