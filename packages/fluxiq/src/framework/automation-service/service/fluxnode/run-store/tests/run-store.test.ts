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
import { FLUXNODE_SECRETS_NEEDED } from "../../secrets/index.ts";
import { createMemoryFluxNodeRunStore, createProjectFluxNodeRunStore, FLUXNODE_INTERRUPTED, fluxNodeRunRecordOf, fluxNodeRunRestored, type FluxNodeRunRecord } from "../index.ts";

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
    expect(back.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", resumeHandle: "resume.fnr-0000000003", projectId: "p1", waitingFor: expect.stringMatching(/FluxIQ restarted/u) });
    expect(back.owner).toEqual({ principal: "person", actorUserId: "user.ana" });
    expect(back.eventsAfter(0).map((event) => event.type)).toEqual(["step", "cost", "ended"]);
  });

  it("a run Core stopped under in its attempt names that attempt, so its resume carries it on, and keeps naming it when recorded again", () => {
    const run = new FluxNodeRun("fnr-9", target("p1"), { inputs: {} }, "/events", () => 10);
    let woken = 0;
    run.listen(() => { woken += 1; });
    run.attemptKept("attempt.kept-1");
    // The store is woken at once, so a Core killed from here has it written.
    expect(woken).toBe(1);
    const record = fluxNodeRunRecordOf(run, { pipeline: false });
    expect(record.attemptId).toBe("attempt.kept-1");
    const back = fluxNodeRunRestored(record, "resume.fnr-0000000009", () => 50);
    expect(back.result).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_INTERRUPTED, attemptId: "attempt.kept-1" });
    expect(parseFluxNodeRunResult(back.result).ok).toBe(true);
    expect(fluxNodeRunRecordOf(back, { pipeline: false }).attemptId).toBe("attempt.kept-1");
    // One with no attempt on the record names none.
    expect(fluxNodeRunRestored(recordOf("fnr-10", "p1"), "resume.fnr-0000000010", () => 50).result?.attemptId).toBeUndefined();
  });

  it("one whose secret inputs were withheld waits for its person too, with a handle, asking for them again, and never fails", () => {
    const back = fluxNodeRunRestored(recordOf("fnr-4", "p1", { secretsWithheld: true }), "resume.fnr-0000000004", () => 50);
    expect(back.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", resumeHandle: "resume.fnr-0000000004", waitingFor: FLUXNODE_SECRETS_NEEDED });
    expect(back.result?.endingCode).toBeUndefined();
    expect(parseFluxNodeRunResult(back.result).ok).toBe(true);
  });

  it("one read back and recorded again still says its inputs were withheld, so a second restart asks for them too", () => {
    const run = new FluxNodeRun("fnr-8", target("p1"), { inputs: { title: "Atlas", password: "hunter22" } }, "/events", () => 10, ["hunter22"]);
    const back = fluxNodeRunRestored(fluxNodeRunRecordOf(run, { pipeline: false }), "resume.fnr-0000000008", () => 50);
    const again = fluxNodeRunRecordOf(back, { pipeline: false });
    expect(again).toMatchObject({ secretsWithheld: true, carried: { inputs: { title: "Atlas", password: "[withheld]" } } });
    const twice = fluxNodeRunRestored(again, "resume.fnr-0000000008", () => 60);
    expect(twice.result).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_SECRETS_NEEDED });
    expect(fluxNodeRunRecordOf(twice, { pipeline: false }).secretsWithheld).toBe(true);
  });

  it("one whose ending was kept asks for its secret inputs beside what it waits for, once, and only where it waits for a person", () => {
    const kept = (over: Partial<FluxNodeRunResult>) => recordOf("fnr-9", "p1", { secretsWithheld: true, result: { ...ended("fnr-9", "p1"), status: "waiting_for_person", resumeHandle: "resume.fnr-0000000009", waitingFor: "It needs your OK before it does something that cannot be taken back.", waitingReason: "person", ...over } });
    const words = (record: FluxNodeRunRecord) => {
      const back = fluxNodeRunRestored(record, "resume.fnr-0000000009", () => 50);
      expect(parseFluxNodeRunResult(back.result).ok).toBe(true);
      return back.result?.waitingFor;
    };
    expect(words(kept({}))).toBe(`It needs your OK before it does something that cannot be taken back. ${FLUXNODE_SECRETS_NEEDED}`);
    // A run Core restarted under says it once, whichever way its ending was kept, and however often it is read back.
    expect(words(kept({ waitingFor: FLUXNODE_INTERRUPTED }))).toBe(FLUXNODE_SECRETS_NEEDED);
    expect(words(kept({ waitingFor: `Allow it. ${FLUXNODE_SECRETS_NEEDED}` }))).toBe(`Allow it. ${FLUXNODE_SECRETS_NEEDED}`);
    // The longest words a wait may carry still leave the request whole.
    expect(words(kept({ waitingFor: "w".repeat(4000) }))).toMatch(/^w+ Core restarted, and it never keeps.* from where it was\.$/u);
    const spent = recordOf("fnr-9", "p1", { secretsWithheld: true, result: { ...ended("fnr-9", "p1"), status: "budget_out", resumeHandle: "resume.fnr-0000000009" } });
    expect(words(spent)).toBeUndefined();
    expect(words({ ...kept({}), secretsWithheld: false })).toBe("It needs your OK before it does something that cannot be taken back.");
  });

  it("names exactly the inputs to give again, text or JSON, on every ending that can be carried on, a pipeline's rows included, and tells the same ending", () => {
    const run = new FluxNodeRun("fnr-12", target("p1"), { inputs: { title: "Atlas", code: "hunter22", note: "say hunter22", rows: [{ user: "ann", password: "hunter22" }] } }, "/events", () => 10, ["hunter22"]);
    const needed = [{ name: "code", takes: "text" }, { name: "note", takes: "text" }, { name: "rows", takes: "json" }];
    const read = (record: FluxNodeRunRecord) => {
      const back = fluxNodeRunRestored(record, "resume.fnr-0000000012", () => 50);
      expect(parseFluxNodeRunResult(back.result).ok).toBe(true);
      const last = back.eventsAfter(0).at(-1);
      if (last?.type === "ended") expect(last.result).toEqual(back.result);
      return back;
    };
    const kept = (over: Partial<FluxNodeRunResult>, pipeline = false): FluxNodeRunRecord => {
      const result = { ...ended("fnr-12", "p1"), ...over };
      return { ...fluxNodeRunRecordOf(run, { pipeline }), result, events: [{ type: "ended", runId: "fnr-12", seq: 1, at: 20, result }] };
    };
    const handle = "resume.fnr-0000000012";
    for (const pipeline of [false, true]) expect(read(fluxNodeRunRecordOf(run, { pipeline })).result).toMatchObject({ status: "waiting_for_person", secretInputsNeeded: needed });
    expect(read(kept({ status: "waiting_for_person", resumeHandle: handle, waitingFor: "Add a key.", waitingReason: "setup" }, true)).result?.secretInputsNeeded).toEqual(needed);
    expect(read(kept({ status: "budget_out", resumeHandle: handle })).result?.secretInputsNeeded).toEqual(needed);
    expect(read(kept({ status: "stopped", resumeHandle: handle })).result?.secretInputsNeeded).toEqual(needed);
    // Nothing to carry on, or nothing withheld: nothing is asked for.
    expect(read(kept({})).result).not.toHaveProperty("secretInputsNeeded");
    expect(read(kept({ status: "stopped" })).result).not.toHaveProperty("secretInputsNeeded");
    const plain = read({ ...kept({ status: "waiting_for_person", resumeHandle: handle, waitingFor: "Sign in." }), secretsWithheld: false });
    expect(plain.result).not.toHaveProperty("secretInputsNeeded");
    expect(JSON.stringify(fluxNodeRunRecordOf(read(fluxNodeRunRecordOf(run, { pipeline: false })), { pipeline: false }))).not.toContain("hunter22");
  });

  it("withholds a secret from what the caller gave, and never from Core's own ids or a declared input's name", () => {
    const carried = {
      inputs: { renew: "renew-me-1", note: "my code is renew-me-1", nested: { list: ["renew-me-1"] } },
      overrides: { judgeCriteria: ["Says renew-me-1 nowhere."] }, context: { taskIdentity: "words" as const, processing: "keep renew-me-1 out" },
      actScope: "fluxnode.run.fnr-renew", taskKey: "fluxnode:library.renew:a", targets: { "library.renew": "a" }, correlationId: "trip-renew"
    };
    const run = new FluxNodeRun("fnr-10", target("p1"), carried, "/events", () => 10, ["renew-me-1", "renew", "words"], { inputNames: ["renew", "note", "nested"] });
    expect(fluxNodeRunRecordOf(run, { pipeline: false })).toMatchObject({ secretsWithheld: true });
    expect(fluxNodeRunRecordOf(run, { pipeline: false }).carried).toEqual({
      ...carried, inputs: { renew: "[withheld]", note: "my code is [withheld]", nested: { list: ["[withheld]"] } },
      overrides: { judgeCriteria: ["Says [withheld] nowhere."] }, context: { taskIdentity: "words", processing: "keep [withheld] out" }
    });
  });

  it("says no input was withheld where a secret met elsewhere is in none of them", () => {
    const run = new FluxNodeRun("fnr-11", target("p1"), { inputs: { rows: "from a dataset" } }, "/events", () => 10, ["hunter22"]);
    expect(fluxNodeRunRecordOf(run, { pipeline: true })).toMatchObject({ secretsWithheld: false, carried: { inputs: { rows: "from a dataset" } } });
  });

  it("keeps recorded settings provenance across snapshot and restore, including interrupted runs", () => {
    const run = new FluxNodeRun("fnr-13", target("p1"), { inputs: {} }, "/events", () => 10);
    run.settings = {
      retries: { value: 2, setBy: "run", applied: { value: 3, why: "Retries are at least 3." } },
      budgetUsd: { value: 1, setBy: "server", from: "fluxiq.settings.json" }
    };
    const record = fluxNodeRunRecordOf(run, { pipeline: false });
    expect(record.settings).toEqual(run.settings);
    const interrupted = fluxNodeRunRestored(record, "resume.fnr-0000000013", () => 50);
    expect(interrupted.settings).toEqual(run.settings);
    expect(interrupted.result?.settings).toEqual(run.settings);
    expect(parseFluxNodeRunResult(interrupted.result).ok).toBe(true);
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
