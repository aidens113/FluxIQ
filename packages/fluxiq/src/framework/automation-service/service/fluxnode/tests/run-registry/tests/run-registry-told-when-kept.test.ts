// A program reading a run's events is told only what the run's record holds once it is written, so a Core killed under
// the run reads back every event the program read and numbers its ending after them: the program, which skips what it
// has read, still hears how the run ended. Before, an event was told as it was made and written after, so a record cut
// off by the kill could number the ending below what the program had read, and the program never heard it.
import { describe, expect, it } from "vitest";
import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { fluxNodeEventStream } from "../../../events/index.ts";
import { FluxNodeRun } from "../../../fluxnode-run.ts";
import type { FluxNodeRegistered } from "../../../pipeline/index.ts";
import { FluxNodeRunRegistry } from "../../../run-registry.ts";
import type { FluxNodeRunRecord, FluxNodeRunStore } from "../../../run-store/index.ts";

const target = { name: "library.renew", specHash: "e".repeat(64), projectId: "project.1", flowId: "flow.1", flowPath: "nodes/library/renew" };
const registered = { ...target, registeredAt: 1, spec: {} } as unknown as FluxNodeRegistered;

/** A store whose writes land only when the test lets them: `written` is what a process killed now would read back. */
function heldStore(): FluxNodeRunStore & { written: Map<string, FluxNodeRunRecord>; land(): void } {
  const written = new Map<string, FluxNodeRunRecord>();
  let waiting: { record: FluxNodeRunRecord; done: () => void }[] = [];
  return {
    written,
    load: async () => [...written.values()].map((record) => structuredClone(record)),
    save: (record) => new Promise<void>((done) => { waiting.push({ record: structuredClone(record), done }); }),
    land() {
      const now = waiting;
      waiting = [];
      for (const { record, done } of now) {
        written.set(record.runId, record);
        done();
      }
    }
  };
}

/** Lets every pending callback run. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Reads `run`'s events after `after` in the background, as a program does, until it ends or `signal` stops it. */
function follow(run: FluxNodeRun, after: number, signal: AbortSignal): { read: FluxNodeRunEvent[]; done: Promise<void> } {
  const read: FluxNodeRunEvent[] = [];
  const done = (async () => {
    for await (const event of fluxNodeEventStream(run, after, signal)) read.push(event);
  })();
  return { read, done };
}

const step = (label: string) => ({ type: "step", flowId: "flow.1", stepId: label, label, state: "succeeded" }) as const;

describe("a program following a run's events", () => {
  it("is told an event once the run's record holding it is written", async () => {
    const store = heldStore();
    const runs = new FluxNodeRunRegistry(store, () => 5);
    await runs.ready();
    const run = new FluxNodeRun("fnr-1", target, { inputs: {} }, "/events", () => 5);
    runs.add(run, registered, () => new Promise<void>(() => undefined));
    const reading = new AbortController();
    const program = follow(run, 0, reading.signal);

    run.tell(step("one"));
    await settled();
    expect(program.read).toEqual([]);
    store.land();
    await settled();
    expect(program.read.map((event) => event.seq)).toEqual([1]);
    reading.abort();
    await program.done;
  });

  it("hears the ending a Core killed under the run tells, after every event it had read", async () => {
    const store = heldStore();
    const before = new FluxNodeRunRegistry(store, () => 5);
    await before.ready();
    const run = new FluxNodeRun("fnr-2", target, { inputs: {}, actScope: "fluxnode.run.fnr-2" }, "/events", () => 5, [], { owner: { principal: "owner" } });
    before.add(run, registered, () => new Promise<void>(() => undefined));
    const reading = new AbortController();
    const program = follow(run, 0, reading.signal);
    run.tell(step("one"));
    run.tell(step("two"));
    await settled();
    store.land();
    await settled();
    // Told, and the process is killed before the record holding them is written.
    run.tell(step("three"));
    run.tell(step("four"));
    await settled();
    reading.abort();
    await program.done;
    const last = program.read.at(-1)?.seq ?? 0;
    expect(store.written.get("fnr-2")?.events.length).toBeGreaterThanOrEqual(last);

    // Core comes back over what was written, and the program reconnects after the last event it read.
    const after = new FluxNodeRunRegistry(store, () => 50);
    const ready = after.ready();
    await ready;
    const restored = after.get("fnr-2")!.run;
    expect(restored.result).toMatchObject({ status: "waiting_for_person", resumeHandle: "resume.fnr-2" });
    const again = follow(restored, last, new AbortController().signal);
    await settled();
    store.land();
    await again.done;
    expect(again.read.map((event) => event.type)).toEqual(["cost", "ended"]);
    expect(again.read.every((event) => event.seq > last)).toBe(true);
  });
});
