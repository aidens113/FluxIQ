// What lets a held run go, now that no clock does (t1131). An attempt opens its run with its own stop signal, which carries a
// person's Stop of the build and the service's closing (`../../service/answer-first/run-control/open.ts`), so a run a person
// walked away from holds its place -- the call it waits before, and with it the attempt's browser work, the build's lock on
// its Flow and the attempt the service counts as running -- until they resume it, stop it, or its host closes; on a host
// that gives a held run an allowance, until that has passed, when the attempt parks and its place is free (t1131 H-3).

import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioTaskAttemptClosingCancellation, AutomationStudioTaskAttemptParked, AutomationStudioTaskAttemptPlace, automationStudioTaskAttemptsHeldOf, automationStudioTaskAttemptsInFlight, automationStudioTaskAttemptStoppedWords, closeAutomationStudioTaskAttempts, trackAutomationStudioTaskAttempt } from "../../service/answer-first/attempt-in-flight/index.ts";
import { AutomationStudioBuildCancellation } from "../../service/flow-bootstrap-commands/index.ts";
import { AutomationStudioHeldRunAllowance, AutomationStudioRunControlRegistry } from "../index.ts";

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

  it("t1131 H-3: gives its place back once its host's allowance has passed, while the service and its other attempts go on", async () => {
    vi.useFakeTimers();
    const owner = {};
    let other!: () => void;
    const going = trackAutomationStudioTaskAttempt(owner, () => new Promise<string>((resolve) => { other = () => resolve("done"); }));
    let told = 0;
    const { outcome, holding } = await AutomationStudioHeldRunAllowance.within(new AutomationStudioHeldRunAllowance(60_000, () => { told += 1; }), async () => {
      const held = heldAttempt(owner);
      return { outcome: held.outcome, holding: held.holding };
    });
    await holding;
    expect(automationStudioTaskAttemptsInFlight(owner)).toBe(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await outcome).toMatchObject({ value: { outcome: "stop" } });
    expect(told).toBe(1);
    // The place is free, and nothing else heard it: the service is open, and the other attempt ends as it would.
    expect(automationStudioTaskAttemptsInFlight(owner)).toBe(1);
    expect(automationStudioTaskAttemptsHeldOf(owner).closing.signal.aborted).toBe(false);
    other();
    expect(await going).toBe("done");
  });

  it("t1131 H-3: an attempt whose place is given back hears why through its own closing signal, ends what it left open, and is told plainly", async () => {
    const owner = {};
    const seen: { reason?: unknown; ended: string[] } = { ended: [] };
    await trackAutomationStudioTaskAttempt(owner, async (closing) => {
      const place = AutomationStudioTaskAttemptPlace.of(owner)!;
      place.whenParked(async () => { seen.ended.push("session"); });
      expect(automationStudioTaskAttemptsHeldOf(owner).closing.signal).toBe(closing);
      expect(place.giveBack()).toBe(true);
      expect(place.giveBack()).toBe(false);
      seen.reason = closing.reason;
      expect(seen.ended).toEqual([]);
    });
    expect(seen.reason).toBeInstanceOf(AutomationStudioTaskAttemptParked);
    expect(seen.ended).toEqual(["session"]);
    expect(automationStudioTaskAttemptStoppedWords(seen.reason)).toMatchObject({ title: "Set aside until you are ready" });
    expect(automationStudioTaskAttemptStoppedWords(undefined)).toMatchObject({ title: "Stopped while FluxIQ shuts down" });
    // One that ended by itself had nothing of it ended for it.
    await trackAutomationStudioTaskAttempt(owner, async () => { AutomationStudioTaskAttemptPlace.of(owner)!.whenParked(async () => { seen.ended.push("not parked"); }); });
    expect(seen.ended).toEqual(["session"]);
  });

  it("t1131 H-3: a service asked to close from inside one of its attempts closes them all", async () => {
    const owner = {};
    let heard = false;
    let close: Promise<void> | undefined;
    const other = trackAutomationStudioTaskAttempt(owner, (closing) => new Promise<void>((resolve) => closing.addEventListener("abort", () => {
      heard = true;
      resolve();
    })));
    await trackAutomationStudioTaskAttempt(owner, async () => { close = closeAutomationStudioTaskAttempts(owner); });
    await Promise.all([other, close]);
    expect(heard).toBe(true);
  });
});
