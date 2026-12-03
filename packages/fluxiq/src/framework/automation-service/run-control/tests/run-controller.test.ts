import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioHeldRunAllowance, AutomationStudioRunController, AutomationStudioRunControlRegistry } from "../index.ts";

function controller(options: { signal?: AbortSignal } = {}) {
  let clock = 1_000;
  const run = new AutomationStudioRunController({ projectId: "project.one", runId: "run.one", now: () => clock, ...options });
  return { run, advance: (ms: number) => { clock += ms; } };
}

describe("a live run's pause, takeover and resume", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("lets an unpaused run straight through, with no promise to await", () => {
    const { run } = controller();
    expect(run.checkpoint({ nodeId: "a", step: 0 })).toBeNull();
    expect(run.snapshot()).toMatchObject({ state: "running", holder: null, lastNodeId: "a" });
  });

  it("holds at the next checkpoint, never before it, and resumes at the node it held before", async () => {
    const { run } = controller();
    expect(run.pause({ reason: "  Checking the page.  " })).toMatchObject({ state: "pause_requested", holder: "fluxiq", reason: "Checking the page." });
    const held = run.checkpoint({ nodeId: "b", step: 3 });
    expect(held).not.toBeNull();
    expect(run.snapshot()).toMatchObject({ state: "paused", nodeId: "b", step: 3, pausedAt: 1_000 });

    let released: unknown;
    void held!.then((outcome) => { released = outcome; });
    await Promise.resolve();
    expect(released).toBeUndefined();

    expect(run.resume()).toMatchObject({ state: "running", holder: null });
    expect(await held).toEqual({ outcome: "resume", afterManualAction: false });
    expect(run.snapshot().history.map((event) => event.kind)).toEqual(["pause_requested", "paused", "resumed"]);
    expect(run.snapshot().history[2]).toMatchObject({ nodeId: "b", afterManualAction: false });
  });

  it("hands the page to a person on takeover, and records a manual action on Continue", async () => {
    const { run } = controller();
    run.pause();
    const held = run.checkpoint({ nodeId: "login", step: 1 })!;
    expect(run.pause({ holder: "person", reason: "Solve the CAPTCHA." })).toMatchObject({ state: "paused", holder: "person", reason: "Solve the CAPTCHA." });
    // A plain pause never takes the page back from a person.
    expect(run.pause()).toMatchObject({ holder: "person" });
    run.resume({ afterManualAction: true, note: "Solved it." });
    expect(await held).toEqual({ outcome: "resume", afterManualAction: true });
    expect(run.snapshot().history.at(-1)).toMatchObject({ kind: "resumed", nodeId: "login", afterManualAction: true, note: "Solved it." });
  });

  it("withdraws a pause resumed before the run reached a checkpoint", () => {
    const { run } = controller();
    run.pause();
    run.resume();
    expect(run.checkpoint({ nodeId: "a", step: 0 })).toBeNull();
    expect(run.snapshot().state).toBe("running");
  });

  it("lets a held run go as stopped when the run is cancelled", async () => {
    const abort = new AbortController();
    const { run } = controller({ signal: abort.signal });
    run.pause();
    const held = run.checkpoint({ nodeId: "a", step: 2 })!;
    abort.abort("Stopped by the person.");
    expect(await held).toEqual({ outcome: "stop", message: "Run cancelled while it was paused." });
    expect(run.snapshot().history.at(-1)).toMatchObject({ kind: "stopped_while_paused", nodeId: "a" });
    // A cancelled run cannot be paused again.
    expect(run.pause().state).toBe("running");
  });

  it("holds a paused run past the old fifteen minutes until the person resumes it: no clock stops it (t1131)", async () => {
    vi.useFakeTimers();
    const { run, advance } = controller();
    run.pause();
    const held = run.checkpoint({ nodeId: "a", step: 0 })!;
    let settled: unknown;
    void held.then((outcome) => { settled = outcome; });
    advance(2 * 60 * 60_000);
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(settled).toBeUndefined();
    expect(run.snapshot()).toMatchObject({ state: "paused", nodeId: "a" });
    expect(run.snapshot()).not.toHaveProperty("expiresAt");
    run.resume();
    expect(await held).toMatchObject({ outcome: "resume" });
  });

  it("t1131 H-5: counts every control event and keeps the latest, so a snapshot never grows with how often it was held", () => {
    const { run } = controller();
    for (let toggle = 0; toggle < 5_000; toggle += 1) {
      run.pause({ reason: `pause ${toggle}` });
      run.resume();
    }
    const { counts, history } = run.snapshot();
    expect(counts).toMatchObject({ pause_requested: 5_000, resumed: 5_000, paused: 0 });
    expect(history.length).toBeLessThanOrEqual(50);
    expect(history.slice(-2)).toMatchObject([{ kind: "pause_requested", reason: "pause 4999" }, { kind: "resumed" }]);
    expect(JSON.stringify(run.snapshot()).length).toBeLessThan(10_000);
    expect(run.dispose().counts).toEqual(counts);
  });

  describe("on a host that gives a held run an allowance (t1131 H-3)", () => {
    function allowed(ms: number, options: { signal?: AbortSignal } = {}) {
      let over = 0;
      const run = new AutomationStudioRunController({ projectId: "project.one", runId: "run.one", allowance: new AutomationStudioHeldRunAllowance(ms, () => { over += 1; }), ...options });
      return { run, over: () => over };
    }

    it("gives the place back once the hold has lasted it, and not before", async () => {
      vi.useFakeTimers();
      const { run, over } = allowed(60_000);
      run.pause({ holder: "person" });
      const held = run.checkpoint({ nodeId: "a", step: 0 })!;
      let settled: unknown;
      void held.then((outcome) => { settled = outcome; });
      await vi.advanceTimersByTimeAsync(59_999);
      expect(settled).toBeUndefined();
      expect(over()).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toMatchObject({ outcome: "stop" });
      expect(over()).toBe(1);
      expect(run.snapshot()).toMatchObject({ state: "running", counts: { parked: 1, stopped_while_paused: 0 } });
      expect(run.snapshot().history.at(-1)).toMatchObject({ kind: "parked", nodeId: "a" });
    });

    it("never runs while the run works, and starts again at each hold", async () => {
      vi.useFakeTimers();
      const { run, over } = allowed(60_000);
      run.pause();
      const first = run.checkpoint({ nodeId: "a", step: 0 })!;
      await vi.advanceTimersByTimeAsync(50_000);
      run.resume();
      expect(await first).toMatchObject({ outcome: "resume" });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(over()).toBe(0);
      run.pause();
      const second = run.checkpoint({ nodeId: "b", step: 1 })!;
      await vi.advanceTimersByTimeAsync(50_000);
      expect(over()).toBe(0);
      run.resume();
      expect(await second).toMatchObject({ outcome: "resume" });
    });

    it("leaves a Stop and a close as they were: at once, with no park", async () => {
      vi.useFakeTimers();
      const abort = new AbortController();
      const { run, over } = allowed(60_000, { signal: abort.signal });
      run.pause();
      const held = run.checkpoint({ nodeId: "a", step: 0 })!;
      abort.abort();
      expect(await held).toEqual({ outcome: "stop", message: "Run cancelled while it was paused." });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(over()).toBe(0);
      expect(run.snapshot().counts).toMatchObject({ stopped_while_paused: 1, parked: 0 });
      const disposed = allowed(60_000);
      disposed.run.pause();
      const closing = disposed.run.checkpoint({ nodeId: "a", step: 0 })!;
      disposed.run.dispose();
      expect(await closing).toMatchObject({ outcome: "stop" });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(disposed.over()).toBe(0);
    });

    it("is read from the host the run is opened on, and refused where it is no allowance", async () => {
      const registry = new AutomationStudioRunControlRegistry();
      let parked = false;
      await AutomationStudioHeldRunAllowance.within(new AutomationStudioHeldRunAllowance(1, () => { parked = true; }), async () => {
        const gate = registry.open("project.one", "run.one");
        registry.pause("project.one", "run.one", { holder: "person" });
        expect(await gate.checkpoint({ nodeId: "a", step: 0 })).toMatchObject({ outcome: "stop" });
      });
      expect(parked).toBe(true);
      expect(AutomationStudioHeldRunAllowance.current()).toBeUndefined();
      for (const ms of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31]) expect(() => new AutomationStudioHeldRunAllowance(ms, () => undefined)).toThrow(RangeError);
    });
  });

  it("lets a held run go as stopped when the run is disposed", async () => {
    const { run } = controller();
    run.pause();
    const held = run.checkpoint({ nodeId: "a", step: 0 })!;
    expect(run.dispose().state).toBe("running");
    expect(await held).toMatchObject({ outcome: "stop" });
  });

  it("reports adapting while recovery works", () => {
    const { run } = controller();
    run.setPhase("adapting");
    expect(run.snapshot().phase).toBe("adapting");
  });
});
