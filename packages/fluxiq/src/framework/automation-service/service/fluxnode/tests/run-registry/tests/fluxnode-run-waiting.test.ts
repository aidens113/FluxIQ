// A run's state lists the events that wait for an answer, the oldest first, and says how many wait in all (t1131 finding 16).
import { describe, expect, it } from "vitest";
import { fluxNodeRunStateSchema } from "@fluxiq/contracts/fluxnode";
import { FluxNodeRun } from "../../../fluxnode-run.ts";

describe("a run's waiting events", () => {
  it("t1131 finding 16: lists the oldest 64 and counts every one that waits, so a program knows when it is not told them all", async () => {
    const run = new FluxNodeRun("run.1", { name: "n", specHash: "a".repeat(64), projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "/events", () => 1_000);
    const waiting = Array.from({ length: 70 }, () => run.waitFor({ type: "check_needed", eventId: run.nextEventId(), outputs: null, inputs: {} }));
    const state = run.state();
    expect(state.waitingEventIds).toHaveLength(64);
    expect(state.waitingEventIds![0]).toBe("run.1.e1");
    expect(state.waitingCount).toBe(70);
    expect(fluxNodeRunStateSchema.safeParse(state).success).toBe(true);
    run.stop();
    await Promise.all(waiting);
  });

  it("t1131 finding 16: says nothing of waiting while nothing waits", () => {
    const run = new FluxNodeRun("run.2", { name: "n", specHash: "a".repeat(64), projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "/events", () => 1_000);
    expect(run.state()).not.toHaveProperty("waitingCount");
  });
});
