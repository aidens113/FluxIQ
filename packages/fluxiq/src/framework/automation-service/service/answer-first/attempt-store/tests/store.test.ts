// What an attempt left beside its Flow is read strictly: a person's result is either what the
// contract accepts, or a read that says it failed, and never quietly nothing.
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { automationStudioTaskAttemptNoLoopsCaught, type AutomationStudioTaskAttempt } from "@fluxiq/contracts/automation";
import { AutomationStudioAnswerFirstAttemptStore, AutomationStudioAnswerFirstAttemptsUnreadable, type AutomationStudioAnswerFirstAttemptRecord } from "../index.ts";

const PROJECTS = { ensureProjectStructure: async () => undefined } as unknown as ConstructorParameters<typeof AutomationStudioAnswerFirstAttemptStore>[2];
const cleanups: string[] = [];
afterEach(async () => { for (const dir of cleanups.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 }); });

const attempt = (attemptId: string, status: "achieved" | "working" = "achieved"): AutomationStudioTaskAttempt => ({
  taskId: "task.1", attemptId, ordinal: 1, projectId: "project.1", flowId: "flow.1", path: "explore", status,
  spend: { calls: 1, inputTokens: 1, outputTokens: 1, usd: 0.01, ms: 1 }, budget: { usd: 5 }, liveSteps: 1, loopsCaught: automationStudioTaskAttemptNoLoopsCaught(), startedAtMs: 1,
  ...(status === "achieved" ? { endedAtMs: 2 } : {})
});
const record = (attemptId: string, status?: "achieved" | "working"): AutomationStudioAnswerFirstAttemptRecord => ({ attempt: attempt(attemptId, status), tried: { version: 1, tried: [], approaches: 0 } });

/**
 * Writes the store's file as the store writes it, in its storage's version 1 envelope (`ProgramJsonStore`), so a file
 * handed one bad field is refused for that field and not for its envelope.
 */
async function writeAttempts(file: string, attempts: unknown[]): Promise<void> {
  await writeFile(file, JSON.stringify({ version: 1, data: { kind: "answer_first_attempts", schemaVersion: 1, projectId: "project.1", flowId: "flow.1", attempts } }));
}

async function onDisk() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-attempts-"));
  cleanups.push(dir);
  const flows = { flowDirectory: () => dir };
  return { dir, flows, store: new AutomationStudioAnswerFirstAttemptStore({ root: dir }, flows, PROJECTS) };
}

describe("the attempt store", () => {
  it("keeps an attempt in its place by id, oldest first, and reads it back from a new store", async () => {
    const { store, dir, flows } = await onDisk();
    await store.save("project.1", "flow.1", record("attempt.1", "working"));
    await store.save("project.1", "flow.1", record("attempt.2", "working"));
    await store.save("project.1", "flow.1", record("attempt.1", "achieved"));
    const again = new AutomationStudioAnswerFirstAttemptStore({ root: dir }, flows, PROJECTS);
    expect((await again.list("project.1", "flow.1")).map((each) => [each.attempt.attemptId, each.attempt.status])).toEqual([["attempt.1", "achieved"], ["attempt.2", "working"]]);
    await expect(again.get("project.1", "flow.1", "attempt.2")).resolves.toMatchObject({ attempt: { attemptId: "attempt.2" } });
    await expect(again.latest("project.1", "flow.1")).resolves.toMatchObject({ attempt: { attemptId: "attempt.2" } });
    await expect(again.get("project.1", "flow.1", "attempt.none")).resolves.toBeUndefined();
  });

  it("takes back one attempt by its id, leaves the others, and does nothing for one it does not hold", async () => {
    const { store } = await onDisk();
    await store.save("project.1", "flow.1", record("attempt.one"));
    await store.save("project.1", "flow.1", record("attempt.two"));
    await store.remove("project.1", "flow.1", "attempt.one");
    await store.remove("project.1", "flow.1", "attempt.never");
    expect((await store.list("project.1", "flow.1")).map((each) => each.attempt.attemptId)).toEqual(["attempt.two"]);
  });

  it("puts what the task's memory decided on the attempt's row and changes nothing else of it, across a new store (t1138)", async () => {
    const { store, dir, flows } = await onDisk();
    await store.save("project.1", "flow.1", { ...record("attempt.1"), candidateId: "candidate.1", replay: { stood: true } });
    await store.save("project.1", "flow.1", record("attempt.2"));
    const before = await store.list("project.1", "flow.1");
    expect(before.map((each) => Object.hasOwn(each, "provenWhole"))).toEqual([false, false]);
    await store.saveProvenWhole("project.1", "flow.1", "attempt.1", false);
    const again = new AutomationStudioAnswerFirstAttemptStore({ root: dir }, flows, PROJECTS);
    expect(await again.list("project.1", "flow.1")).toEqual([{ ...before[0], provenWhole: false }, before[1]]);
    await again.saveProvenWhole("project.1", "flow.1", "attempt.1", true);
    expect(await again.get("project.1", "flow.1", "attempt.1")).toEqual({ ...before[0], provenWhole: true });
    // No row to put it on is said, never a new row made of nothing but a decision.
    await expect(again.saveProvenWhole("project.1", "flow.1", "attempt.none", true)).rejects.toThrow("no stored row");
    // A decision that is no yes or no is a file that cannot be read, never a guess.
    const name = (await readdir(dir)).find((each) => each.startsWith("answer-attempts"))!;
    await writeAttempts(path.join(dir, name), [{ ...record("attempt.1"), provenWhole: "yes" }]);
    await expect(again.list("project.1", "flow.1")).rejects.toBeInstanceOf(AutomationStudioAnswerFirstAttemptsUnreadable);
  });

  it("keeps how a replay was checked across a new store, and reads a verdict it does not know as a file it cannot read (t897)", async () => {
    const { store, dir, flows } = await onDisk();
    await store.save("project.1", "flow.1", { ...record("attempt.1"), replay: { stood: true } });
    await store.save("project.1", "flow.1", { ...record("attempt.2"), replay: { stood: false, deviation: "act_not_done" } });
    const again = new AutomationStudioAnswerFirstAttemptStore({ root: dir }, flows, PROJECTS);
    expect((await again.list("project.1", "flow.1")).map((each) => each.replay)).toEqual([{ stood: true }, { stood: false, deviation: "act_not_done" }]);
    const name = (await readdir(dir)).find((each) => each.startsWith("answer-attempts"))!;
    await writeAttempts(path.join(dir, name), [{ ...record("attempt.1"), replay: { stood: false, deviation: "a word nobody wrote" } }]);
    await expect(again.list("project.1", "flow.1")).rejects.toBeInstanceOf(AutomationStudioAnswerFirstAttemptsUnreadable);
  });

  it("t1131 finding 16: keeps an attempt that can be carried on however many ended since, and drops ended ones past the newest", async () => {
    const { store, dir, flows } = await onDisk();
    const of = (attemptId: string, taskId: string, status: "achieved" | "working"): AutomationStudioAnswerFirstAttemptRecord => ({ ...record(attemptId), attempt: { ...attempt(attemptId, status), taskId } });
    // The file as an attempt that can be carried on and 119 ended ones after it at another task leave it, written at once; the
    // store keeps its newest at every save over whatever its file holds, so one real save over it is the 120th. Saving all
    // 120 one by one made 480 disk round trips in a row, which a loaded machine stretched past the test's time (t1182 follow-up).
    await writeAttempts(path.join(dir, "answer-attempts.json"), [of("attempt.waiting", "task.waiting", "working"), ...Array.from({ length: 119 }, (_, at) => of(`attempt.${at}`, "task.repeated", "achieved"))]);
    await store.save("project.1", "flow.1", of("attempt.119", "task.repeated", "achieved"));
    const kept = (await new AutomationStudioAnswerFirstAttemptStore({ root: dir }, flows, PROJECTS).list("project.1", "flow.1")).map((each) => each.attempt.attemptId);
    expect(kept).toEqual(["attempt.waiting", ...Array.from({ length: 100 }, (_, at) => `attempt.${at + 20}`)]);
    // Once a later attempt at its task is what the task goes on with, it is ended history too.
    await store.save("project.1", "flow.1", of("attempt.later", "task.waiting", "achieved"));
    expect((await store.list("project.1", "flow.1")).map((each) => each.attempt.attemptId)).not.toContain("attempt.waiting");
  });

  it("lives in memory with no data root", async () => {
    const store = new AutomationStudioAnswerFirstAttemptStore({ root: undefined }, { flowDirectory: () => "" }, PROJECTS);
    await store.save("project.1", "flow.1", record("attempt.1"));
    await expect(store.latest("project.1", "flow.1")).resolves.toMatchObject({ attempt: { attemptId: "attempt.1" } });
  });

  it("says a file it cannot read is unreadable, and a save sets it aside rather than losing either", async () => {
    const { store, dir } = await onDisk();
    await store.save("project.1", "flow.1", record("attempt.1"));
    const name = (await readdir(dir)).find((each) => each.startsWith("answer-attempts"))!;
    await writeAttempts(path.join(dir, name), [{ attempt: { ...attempt("attempt.1"), status: "failed" }, tried: { version: 1, tried: [], approaches: 0 } }]);
    await expect(store.list("project.1", "flow.1")).rejects.toBeInstanceOf(AutomationStudioAnswerFirstAttemptsUnreadable);
    await store.save("project.1", "flow.1", record("attempt.2"));
    expect(existsSync(path.join(dir, `${name}.unreadable`))).toBe(true);
    expect((await store.list("project.1", "flow.1")).map((each) => each.attempt.attemptId)).toEqual(["attempt.2"]);
  });

  it("keeps fluxNodeRunId across saves and rejects invalid linkage values", async () => {
    const { store, dir, flows } = await onDisk();
    await store.save("project.1", "flow.1", { ...record("attempt.1"), fluxNodeRunId: "fnr-link-1" });
    const again = new AutomationStudioAnswerFirstAttemptStore({ root: dir }, flows, PROJECTS);
    expect((await again.get("project.1", "flow.1", "attempt.1"))?.fluxNodeRunId).toBe("fnr-link-1");
    await expect(store.save("project.1", "flow.1", { ...record("attempt.2"), fluxNodeRunId: "   " })).rejects.toThrow("Invalid FluxNode run id.");
    const name = (await readdir(dir)).find((each) => each.startsWith("answer-attempts"))!;
    await writeAttempts(path.join(dir, name), [{ ...record("attempt.1"), fluxNodeRunId: 42 }]);
    await expect(again.list("project.1", "flow.1")).rejects.toBeInstanceOf(AutomationStudioAnswerFirstAttemptsUnreadable);
  });
});
