import { describe, expect, it } from "vitest";
import { jsonEqual } from "../../json/index.ts";
import { parseFluxNodeRunEvent, type FluxNodeRunEvent } from "../../run/index.ts";
import { formatFluxNodeEventFrame, parseFluxNodeEventFrame } from "../index.ts";

describe("complete event serialization", () => {
  it("preserves exact ordinary wire text, including omitted optional undefined members", () => {
    const events: FluxNodeRunEvent[] = [
      { runId: "run_1", seq: 1, at: 1, type: "step", flowId: "flow_1", stepId: "step_1", label: "Working", state: "started", attempt: undefined },
      {
        runId: "run_1",
        seq: 2,
        at: 2,
        type: "ended",
        result: {
          runId: "run_1",
          name: "data.example",
          flowId: "flow_1",
          flowPath: "data/example",
          status: "stopped",
          outputs: undefined,
          verdict: { label: "unverified" },
          path: "explored",
          cost: { calls: 0, tokens: 0, usd: 0 },
          timings: { startedAt: 1, endedAt: 2, durationMs: 1 }
        }
      }
    ];
    for (const event of events) {
      const expected = `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
      expect(formatFluxNodeEventFrame(event)).toBe(expected);
      expect(parseFluxNodeEventFrame(expected).ok).toBe(true);
    }
  });

  it("round-trips accepted 12000-level check outputs and complete long text", () => {
    const depth = 12000;
    const text = "x".repeat(80 * 1024);
    let outputs: { [key: string]: unknown } = { text };
    for (let index = 0; index < depth; index += 1) {
      outputs = { child: outputs };
    }
    const accepted = parseFluxNodeRunEvent({ runId: "run_1", seq: 3, at: 3, type: "check_needed", eventId: "event_1", outputs, inputs: {} });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok || accepted.value.type !== "check_needed") return;
    const frame = formatFluxNodeEventFrame(accepted.value);
    const complete = '{"child":'.repeat(depth) + `{"text":"${text}"}` + "}".repeat(depth);
    expect(frame).toContain(`"outputs":${complete},"inputs":{}`);
    const parsed = parseFluxNodeEventFrame(frame);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.value.type !== "check_needed") return;
    expect(jsonEqual(parsed.value.outputs, accepted.value.outputs)).toBe(true);
    expect(jsonEqual(parsed.value.inputs, {})).toBe(true);
  });
});
