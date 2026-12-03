// What lets a held run go, now that no clock does (t1131). An attempt opens its run with its own stop signal, which carries a
// person's Stop of the build and the service's closing (`../../service/answer-first/run-control/open.ts`), so a run a person
// walked away from holds its place -- the call it waits before, and with it the attempt's browser work, the build's lock on
// its Flow and the attempt the service counts as running -- until they resume it, stop it, or its host closes.

import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioTaskAttemptClosingCancellation, closeAutomationStudioTaskAttempts, trackAutomationStudioTaskAttempt } from "../../service/answer-first/attempt-in-flight/index.ts";
import { AutomationStudioBuildCancellation } from "../../service/flow-bootstrap-commands/index.ts";
import { AutomationStudioRunControlRegistry } from "../index.ts";

afterEach(() => { vi.useRealTimers(); });

/** An attempt of `owner` that a person holds at its first step, as the service runs one; its answer is the hold's. */
function heldAttempt(owner: object) {
  const registry = new AutomationStudioRunControlRegistry();
  const builds = new AutomationStudioBuildCancellation();
  let held!: () => void;
  const holding = new Promise<void>((resolve) => { held = resolve; });
  const answer = trackAutomationStudioTaskAttempt(owner, (closing) => builds.run("project.1", "flow.1", async () => {
    const cancellation = automationStudioTaskAttemptClosingCancellation(builds, closing);
    const gate = registry.open("project.1", "run.1", cancellation.signal());
    try {
      registry.pause("project.1", "run.1", { holder: "person" });
      const hold = gate.checkpoint({ nodeId: "press", step: 1 })!;
      held();
      return await hold;
    } finally {
      registry.close("project.1", "run.1");
    }
  }));
  const outcome = answer.then((value) => ({ value }), (error: unknown) => ({ error }));
  return { registry, builds, outcome, holding };
}

describe("a held run", () => {
  it("is still held after hours, and is let go as stopped by a person's Stop", async () => {
    vi.useFakeTimers();
    const { registry, builds, outcome, holding } = heldAttempt({});
    await holding;
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    expect(registry.snapshot("project.1", "run.1")).toMatchObject({ state: "paused", holder: "person" });

    expect(builds.cancel("project.1", "flow.1")).toBe(true);
    expect(await outcome).toMatchObject({ error: { name: "AbortError" } });
    // Nothing of it is left on the run control.
    expect(registry.snapshot("project.1", "run.1")).toBeNull();
  });

  it("is let go when its host closes, which waits for it and no longer", async () => {
    const owner = {};
    const { registry, outcome, holding } = heldAttempt(owner);
    await holding;

    await closeAutomationStudioTaskAttempts(owner);
    expect(await outcome).toMatchObject({ value: { outcome: "stop" } });
    expect(registry.snapshot("project.1", "run.1")).toBeNull();
  });
});
