// Where FluxNode run records are kept (t1114 I-2): a run as its record keeps it (no secret value), read back
// as it ended or, when Core stopped under it, waiting for a person to say whether it goes on; and the project
// store finding every run again from a new store over the same directory.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFluxNodeRunResult, type FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it } from "vitest";
import { AutomationStudioProjectPaths } from "../../../paths/index.ts";
import { FluxNodeRun } from "../../fluxnode-run.ts";
import { createMemoryFluxNodeRunStore, createProjectFluxNodeRunStore, fluxNodeRunRecordOf, fluxNodeRunRestored, type FluxNodeRunRecord } from "../index.ts";

const target = (projectId: string) => ({ name: "library.renew", specHash: "a".repeat(64), projectId, flowId: "flow.1", flowPath: "nodes/library/renew" });
const ended = (runId: string, projectId: string): FluxNodeRunResult => ({ runId, name: "library.renew", specHash: "a".repeat(64), flowId: "flow.1", flowPath: "nodes/library/renew", status: "achieved", verdict: { label: "unverified" }, path: "explored", cost: { calls: 2, tokens: 30, usd: 0.002 }, timings: { startedAt: 10, endedAt: 20, durationMs: 10 }, projectId });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function recordOf(runId: string, projectId: string, over: Partial<FluxNodeRunRecord> = {}): FluxNodeRunRecord {
  const run = new FluxNodeRun(runId, target(projectId), { inputs: { card: "1234" }, actScope: `fluxnode.run.${runId}` }, `/api/fluxnode/v1/runs/${runId}/events`, () => 10, [], { owner: { principal: "person", actorUserId: "user.ana" } });
  run.tell({ type: "step", flowId: "flow.1", stepId: "renew", label: "Renewed the card.", state: "succeeded" });
  return { ...fluxNodeRunRecordOf(run, { pipeline: false }), ...over };
}

describe("a run's record", () => {
  it("keeps the run as told, and no secret input's value", () => {
    const run = new FluxNodeRun("fnr-1", target("p1"), { inputs: { title: "Atlas", password: "hunter22" } }, "/events", () => 10, ["hunter22"]);
    run.tell({ type: "step", flowId: "flow.1", stepId: "login", label: "Typed hunter22 in.", state: "succeeded" });
    run.end(ended("fnr-1", "p1"));
    const record = fluxNodeRunRecordOf(run, { pipeline: false, home: "p1", idempotency: { slot: "k", digest: "d" } });
    expect(JSON.stringify(record)).not.toContain("hunter22");
    expect(record).toMatchObject({ secretsWithheld: true, home: "p1", idempotency: { slot: "k", digest: "d" }, result: { status: "achieved" }, owner: { principal: "owner" } });
    expect(record.carried.inputs.title).toBe("Atlas");
    expect(record.events.map((event) => event.type)).toEqual(["step", "cost", "ended"]);
  });

  it("an ended run reads back as it ended, telling nothing again", () => {
    const run = new FluxNodeRun("fnr-2", target("p1"), { inputs: {} }, "/events", () => 10);
    run.end(ended("fnr-2", "p1"));
    const back = fluxNodeRunRestored(fluxNodeRunRecordOf(run, { pipeline: false }), "resume.fnr-0000000002", () => 99);
    expect(back.state()).toEqual(run.state());
    expect(back.eventsAfter(0)).toEqual(run.eventsAfter(0));
  });

  it("a run Core stopped under reads back waiting for a person, with a handle that continues it", () => {
    const back = fluxNodeRunRestored(recordOf("fnr-3", "p1"), "resume.fnr-0000000003", () => 50);
    expect(parseFluxNodeRunResult(back.result).ok).toBe(true);
    expect(back.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", resumeHandle: "resume.fnr-0000000003", projectId: "p1", waitingFor: expect.stringMatching(/Core restarted/u) });
    expect(back.owner).toEqual({ principal: "person", actorUserId: "user.ana" });
    expect(back.eventsAfter(0).map((event) => event.type)).toEqual(["step", "cost", "ended"]);
  });

  it("one whose secret inputs were withheld cannot be continued from its record, so it ends failed, saying why", () => {
    const back = fluxNodeRunRestored(recordOf("fnr-4", "p1", { secretsWithheld: true }), "resume.fnr-0000000004", () => 50);
    expect(back.result).toMatchObject({ status: "failed", endingCode: "run_failed", endingCause: expect.stringMatching(/secret inputs/u) });
    expect(back.result?.resumeHandle).toBeUndefined();
    expect(parseFluxNodeRunResult(back.result).ok).toBe(true);
  });
});

describe("run stores", () => {
  it("the memory store gives back what was saved, newest save of a run winning", async () => {
    const store = createMemoryFluxNodeRunStore();
    await store.save(recordOf("fnr-5", "p1"));
    await store.save({ ...recordOf("fnr-5", "p1"), result: ended("fnr-5", "p1") });
    expect((await store.load()).map((record) => [record.runId, record.result?.status])).toEqual([["fnr-5", "achieved"]]);
  });

  it("the project store keeps each run in its own project, and a new store over the same directory finds every one", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-run-store-"));
    cleanups.push(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 }));
    const service = { projectPaths: new AutomationStudioProjectPaths(root), projects: { ensureProjectStructure: async () => undefined } } as unknown as Parameters<typeof createProjectFluxNodeRunStore>[0];
    const first = createProjectFluxNodeRunStore(service, { find: async () => "owner", make: async () => "owner" });
    const saves = [first.save(recordOf("fnr-6", "owner")), first.save(recordOf("fnr-7", "home")), first.save({ ...recordOf("fnr-7", "home"), result: ended("fnr-7", "home") })];
    await Promise.all(saves);
    const again = createProjectFluxNodeRunStore(service, { find: async () => "owner", make: async () => "owner" });
    const loaded = await again.load();
    expect(loaded.map((record) => [record.runId, record.target.projectId, record.result?.status ?? "running"]).sort()).toEqual([["fnr-6", "owner", "running"], ["fnr-7", "home", "achieved"]]);
  });
});
