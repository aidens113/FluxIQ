// The registry over its run store (t1114 I-2): stored runs read back once, a run Core stopped under ended
// waiting for a person and written again, its handle continuing it for its own person only, and every run
// a live registry holds written through as it changes.
import { describe, expect, it } from "vitest";
import type { FluxNodeCaller } from "../../../fluxnode-service.ts";
import { FluxNodeRun } from "../../../fluxnode-run.ts";
import { FluxNodeRunRegistry } from "../../../run-registry.ts";
import { createMemoryFluxNodeRunStore, fluxNodeRunRecordOf, type FluxNodeRunRecord, type FluxNodeRunStore } from "../../../run-store/index.ts";
import type { FluxNodeRegistered } from "../../../pipeline/index.ts";
import { FLUXNODE_SECRETS_NEEDED } from "../../../secrets/index.ts";

const ANA: FluxNodeCaller = { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "s.ana" };
const BO: FluxNodeCaller = { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.bo", actorSessionId: "s.bo" };
const target = { name: "library.renew", specHash: "e".repeat(64), projectId: "project.1", flowId: "flow.1", flowPath: "nodes/library/renew" };

/** A store that keeps every save, so what was written can be read. */
function watched(): FluxNodeRunStore & { saved: FluxNodeRunRecord[] } {
  const inner = createMemoryFluxNodeRunStore();
  const saved: FluxNodeRunRecord[] = [];
  return {
    saved,
    load: () => inner.load(),
    save: async (record) => {
      saved.push(record);
      await inner.save(record);
    }
  };
}

describe("FluxNodeRunRegistry over a run store", () => {
  it("a run Core stopped under ends waiting for its person, is written again, and only that person can continue it", async () => {
    const store = watched();
    const unfinished = new FluxNodeRun("fnr-1", target, { inputs: {}, actScope: "fluxnode.run.fnr-1" }, "/events", () => 5, [], { owner: { principal: "person", actorUserId: "user.ana" } });
    await store.save(fluxNodeRunRecordOf(unfinished, { pipeline: false, idempotency: { slot: JSON.stringify(["person", "user.ana", "k"]), digest: "\"d\"" } }));
    store.saved.length = 0;
    const runs = new FluxNodeRunRegistry(store, () => 50);
    await runs.ready();
    expect(runs.visible(ANA, "fnr-1")?.run.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", resumeHandle: "resume.fnr-1" });
    expect(runs.visible(BO, "fnr-1")).toBeUndefined();
    expect(runs.resumable(ANA, "resume.fnr-1")?.run.runId).toBe("fnr-1");
    expect(runs.resumable(BO, "resume.fnr-1")).toBeUndefined();
    expect(runs.keyed({ principal: "person", actorUserId: "user.ana" }, "k", "d")).toEqual({ runId: "fnr-1" });
    expect(runs.keyed({ principal: "person", actorUserId: "user.bo" }, "k", "d")).toBeUndefined();
    await runs.close();
    expect(store.saved.at(-1)).toMatchObject({ runId: "fnr-1", result: { status: "waiting_for_person" } });
  });

  it("a run whose record withheld its secret inputs still asks for them after a second restart", async () => {
    const store = watched();
    const unfinished = new FluxNodeRun("fnr-3", target, { inputs: { code: "card-code-5521" }, actScope: "fluxnode.run.fnr-3" }, "/events", () => 5, ["card-code-5521"], { owner: { principal: "person", actorUserId: "user.ana" } });
    await store.save(fluxNodeRunRecordOf(unfinished, { pipeline: false }));
    for (const restarted of ["once", "twice"]) {
      const runs = new FluxNodeRunRegistry(store, () => 50);
      await runs.ready();
      const held = runs.resumable(ANA, "resume.fnr-3");
      expect(held?.run.inputsWithheld, restarted).toBe(true);
      expect(held?.run.result, restarted).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_SECRETS_NEEDED });
      await runs.close();
      expect(store.saved.at(-1), restarted).toMatchObject({ secretsWithheld: true, carried: { inputs: { code: "[withheld]" }, actScope: "fluxnode.run.fnr-3" } });
    }
  });

  it("a live run is written as it starts, as it tells, and as it ends", async () => {
    const store = watched();
    const runs = new FluxNodeRunRegistry(store, () => 5);
    await runs.ready();
    const run = new FluxNodeRun("fnr-2", target, { inputs: {} }, "/events", () => 5);
    const registered = { ...target, registeredAt: 1, spec: {} } as unknown as FluxNodeRegistered;
    let release: () => void = () => undefined;
    const working = new Promise<void>((resolve) => { release = resolve; });
    runs.add(run, registered, () => working);
    run.tell({ type: "step", flowId: "flow.1", stepId: "s", label: "A step.", state: "succeeded" });
    run.end({ runId: "fnr-2", name: target.name, specHash: target.specHash, flowId: target.flowId, flowPath: target.flowPath, status: "achieved", verdict: { label: "unverified" }, path: "explored", cost: { calls: 0, tokens: 0, usd: 0 }, timings: { startedAt: 5, endedAt: 5, durationMs: 0 } });
    release();
    await runs.close();
    expect(store.saved[0]).toMatchObject({ runId: "fnr-2", events: [] });
    expect(store.saved.at(-1)).toMatchObject({ runId: "fnr-2", result: { status: "achieved" } });
    expect(store.saved.at(-1)?.events.map((event) => event.type)).toEqual(["step", "cost", "ended"]);
  });
});
