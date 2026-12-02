// Following a run yields its `activity` and `offline` events, typed and in order, between the live steps.
import { formatFluxNodeEventFrame, type FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { describe, expect, it } from "vitest";
import { followRun } from "../follow-run.ts";
import type { Transport } from "../transport.ts";

const at = 1_000;
const events: FluxNodeRunEvent[] = [
  { runId: "r", seq: 1, at, type: "activity", kind: "thought", title: "Looking for the search box", detail: "Because it is the way in.", flowId: "f" },
  { runId: "r", seq: 2, at, type: "step", flowId: "f", stepId: "open", label: "Open the page", state: "started" },
  { runId: "r", seq: 3, at, type: "offline", phase: "started", scope: "after_draft" },
  { runId: "r", seq: 4, at, type: "offline", phase: "ended", scope: "after_draft", outcome: { passed: 2, failed: 0, notCovered: 1, verdict: "All covered recordings passed" } },
  { runId: "r", seq: 5, at, type: "activity", kind: "status", title: "Back live", status: "succeeded" }
];

function transportOf(frames: string): Transport {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frames));
      controller.close();
    }
  });
  return { open: async () => new Response(body) } as unknown as Transport;
}

describe("followRun with activity and offline events", () => {
  it("yields every one, in order", async () => {
    const seen: FluxNodeRunEvent[] = [];
    for await (const event of followRun(transportOf(events.map(formatFluxNodeEventFrame).join("")), "runs/r/events")) {
      seen.push(event);
      if (seen.length === events.length) break;
    }
    expect(seen).toEqual(events);
    const offline = seen.filter((event) => event.type === "offline");
    expect(offline.map((event) => event.phase)).toEqual(["started", "ended"]);
  });
});
