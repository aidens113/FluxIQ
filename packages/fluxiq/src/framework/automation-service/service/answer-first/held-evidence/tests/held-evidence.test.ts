// What attempts hold for a judge is owned (t1131 finding 10): by the attempt while its work here goes on, by its task after,
// and it ends with that owner. However many attempts hold some, none loses its own to another.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioResultTrailStep } from "../../../../../../runtime/result-verification/index.ts";
import { AutomationStudioProjectPaths } from "../../../paths/index.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../attempt-store/index.ts";
import { automationStudioAnswerFirstLiveAttemptsOf } from "../../interrupted/index.ts";
import { automationStudioAnswerFirstTaskMemoryOf, type AutomationStudioAnswerFirstTaskActs } from "../../task-memory/index.ts";
import { automationStudioAnswerFirstTrailsOf } from "../../trail/index.ts";
import { automationStudioAnswerFirstBeforeReadingsOf, automationStudioAnswerFirstCarriedEvidenceOf } from "../../witnesses/index.ts";
import { automationStudioTaskAttemptNoLoopsCaught } from "@fluxiq/contracts/automation";
import { AutomationStudioJudgeEvidenceRetry } from "../../../../../../runtime/result-verification/judge-evidence/index.ts";
import { AutomationStudioAnswerFirstHeldEvidence } from "../index.ts";

const MANY = 300;
/** This process's own directory of sealed files (`../sealed-directory.ts`). */
const OWN = new RegExp(`^fluxiq-evidence-[0-9a-f]{16}-${process.pid}-`, "u");
const ownDirectory = (): string => path.join(os.tmpdir(), readdirSync(os.tmpdir()).find((name) => OWN.test(name))!);
const PAGE = "Round pine dining table";
const NEW = { carriedOn: false, askedAgain: false };
const CARRIED = { carriedOn: true, askedAgain: false };

/** One attempt as `../../attempt/run-attempt.ts` holds for it: live, its trail, its before reading, what its acts landed with. */
function opened(owner: object, attemptId: string) {
  expect(automationStudioAnswerFirstLiveAttemptsOf(owner).claim(attemptId)).toBe(true);
  const trail = automationStudioAnswerFirstTrailsOf(owner).of(attemptId, NEW);
  trail.push({ callId: "c1", did: "site.press", outcome: "succeeded", found: { page: `${PAGE} ${attemptId}` } });
  automationStudioAnswerFirstBeforeReadingsOf(owner).keep(attemptId, { page: `before ${PAGE} ${attemptId}` });
  automationStudioAnswerFirstCarriedEvidenceOf(owner).hold(attemptId, () => new Map<string, AutomationStudioResultTrailStep[]>([["act.1", [...trail]]]));
  return trail;
}

/** Its work here is over: it ended, or it waits for a person. */
async function over(owner: object, attemptId: string): Promise<void> {
  automationStudioAnswerFirstLiveAttemptsOf(owner).release(attemptId);
  await AutomationStudioAnswerFirstHeldEvidence.of(owner).settled();
}

function holds(owner: object, attemptId: string): { before: JsonObject | undefined; acts: string[] } {
  return { before: automationStudioAnswerFirstBeforeReadingsOf(owner).get(attemptId), acts: [...(automationStudioAnswerFirstCarriedEvidenceOf(owner).get(attemptId)?.keys() ?? [])] };
}

const HELD = (attemptId: string) => ({ before: { page: `before ${PAGE} ${attemptId}` }, acts: ["act.1"] });
const NOTHING = { before: undefined, acts: [] };
const NOT_HELD = expect.objectContaining({ did: "core.earlier_calls_not_held" });

const PORTS = { paths: new AutomationStudioProjectPaths(undefined), flows: { flowDirectory: () => "" }, projects: { ensureProjectStructure: async () => undefined } } as unknown as Parameters<typeof automationStudioAnswerFirstAttemptStoreOf>[1] & Parameters<typeof automationStudioAnswerFirstTaskMemoryOf>[1];
const provenance = (attemptId: string) => ({ attemptId, flowId: "flow.1", ordinal: 1, route: "build" as const, steps: [] });
const actsOf = (attemptId: string): AutomationStudioAnswerFirstTaskActs => ({ attemptId, flowId: "flow.1", data: { kind: "attempt_act_record", schemaVersion: 1, acts: [], rows: [] } });
/** An act that landed and stands. */
const STOOD = { id: "act.1", what: "Subscribe", classes: ["send"], state: "landed" as const, keys: ["k1"], handleKeys: [], rows: [], actions: [] } as unknown as AutomationStudioAnswerFirstTaskActs["data"]["acts"][number];
const achievedRecord = (attemptId: string): Parameters<ReturnType<typeof automationStudioAnswerFirstAttemptStoreOf>["save"]>[2] => ({
  attempt: { taskId: "task.1", attemptId, ordinal: 1, projectId: "project.1", flowId: "flow.1", path: "explore", status: "achieved", spend: { calls: 1, inputTokens: 1, outputTokens: 1, usd: 0.01, ms: 1 }, budget: { usd: 5 }, liveSteps: 1, loopsCaught: automationStudioTaskAttemptNoLoopsCaught(), startedAtMs: 1, endedAtMs: 2 },
  tried: { version: 1, tried: [], approaches: 0 }
});

describe("what attempts hold for a judge", () => {
  it("t1131 finding 10: every attempt at work has its own, however many there are", () => {
    const owner = {};
    const trails = Array.from({ length: MANY }, (_, at) => opened(owner, `attempt.${at}`));
    for (let at = 0; at < MANY; at += 1) {
      expect(holds(owner, `attempt.${at}`)).toEqual(HELD(`attempt.${at}`));
      expect(automationStudioAnswerFirstTrailsOf(owner).of(`attempt.${at}`, CARRIED)).toBe(trails[at]);
    }
  });

  it("t1131 finding 10: an attempt that waits holds no memory, and one carried on, or a later attempt, finds it all", async () => {
    const owner = {};
    for (let at = 0; at < MANY; at += 1) {
      opened(owner, `attempt.${at}`);
      await over(owner, `attempt.${at}`);
    }
    expect(AutomationStudioAnswerFirstHeldEvidence.of(owner).inMemory()).toEqual({ trail: 0, before: 0, act_evidence: 0 });
    for (let at = 0; at < MANY; at += 1) expect(holds(owner, `attempt.${at}`)).toEqual(HELD(`attempt.${at}`));
    const trail = automationStudioAnswerFirstTrailsOf(owner).of("attempt.0", CARRIED);
    expect(trail).toEqual([{ callId: "c1", did: "site.press", outcome: "succeeded", found: { page: `${PAGE} attempt.0` } }]);
    expect(AutomationStudioAnswerFirstHeldEvidence.of(owner).inMemory()).toEqual({ trail: 1, before: 0, act_evidence: 0 });
  });

  it("t1131 finding 10: one carried on while it is being put away keeps the trail it adds to", async () => {
    const owner = {};
    const live = automationStudioAnswerFirstLiveAttemptsOf(owner);
    const trail = opened(owner, "attempt.1");
    live.release("attempt.1");
    live.claim("attempt.1");
    const carried = automationStudioAnswerFirstTrailsOf(owner).of("attempt.1", CARRIED);
    expect(carried).toBe(trail);
    carried.push({ did: "site.read", outcome: "succeeded" });
    await over(owner, "attempt.1");
    expect(automationStudioAnswerFirstTrailsOf(owner).of("attempt.1", CARRIED).map((step) => step.did)).toEqual(["site.press", "site.read"]);
  });

  it("t1131 finding 10: what is put away can be read by this service alone", async () => {
    const owner = {};
    opened(owner, "attempt.1");
    await over(owner, "attempt.1");
    const directories = readdirSync(os.tmpdir()).filter((name) => OWN.test(name));
    expect(directories).toHaveLength(1);
    const files = readdirSync(path.join(os.tmpdir(), directories[0]!));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const name of files) {
      expect(name).not.toContain("attempt");
      expect(readFileSync(path.join(os.tmpdir(), directories[0]!, name)).includes(PAGE)).toBe(false);
    }
    expect(holds({}, "attempt.1")).toEqual(NOTHING);
    expect(automationStudioAnswerFirstTrailsOf({}).of("attempt.1", CARRIED)).toEqual([NOT_HELD]);
  });

  it("t1131 finding 10: what was put away and is gone, or was changed since, is not held, and never read as something else", async () => {
    const owner = {};
    opened(owner, "attempt.first");
    await over(owner, "attempt.first");
    const directory = ownDirectory();
    for (const [at, spoil] of [
      (file: string) => rmSync(file),
      (file: string) => writeFileSync(file, "short"),
      (file: string) => writeFileSync(file, Buffer.concat([readFileSync(file).subarray(0, 40), Buffer.alloc(40, 7)]))
    ].entries()) {
      const before = new Set(readdirSync(directory));
      opened(owner, `attempt.${at}`);
      await over(owner, `attempt.${at}`);
      expect(holds(owner, `attempt.${at}`)).not.toEqual(NOTHING);
      const added = readdirSync(directory).filter((name) => !before.has(name));
      expect(added).toHaveLength(3);
      for (const name of added) spoil(path.join(directory, name));
      expect(holds(owner, `attempt.${at}`)).toEqual(NOTHING);
    }
  });

  it("t1131 finding 10: a trail ends with an attempt that achieved its task, and what its acts landed with is still its task's", async () => {
    const owner = {};
    const store = automationStudioAnswerFirstAttemptStoreOf(owner, PORTS);
    opened(owner, "attempt.1");
    await store.save("project.1", "flow.1", {
      attempt: { taskId: "task.1", attemptId: "attempt.1", ordinal: 1, projectId: "project.1", flowId: "flow.1", path: "explore", status: "achieved", spend: { calls: 1, inputTokens: 1, outputTokens: 1, usd: 0.01, ms: 1 }, budget: { usd: 5 }, liveSteps: 1, loopsCaught: automationStudioTaskAttemptNoLoopsCaught(), startedAtMs: 1, endedAtMs: 2 },
      tried: { version: 1, tried: [], approaches: 0 }
    });
    await over(owner, "attempt.1");
    expect(holds(owner, "attempt.1")).toEqual(HELD("attempt.1"));
    expect(automationStudioAnswerFirstTrailsOf(owner).of("attempt.1", CARRIED)).toEqual([NOT_HELD]);
  });

  it("t1131 finding 10: what an attempt held ends when its task goes on from another, and not before", async () => {
    const owner = {};
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    const held = AutomationStudioAnswerFirstHeldEvidence.of(owner);
    opened(owner, "attempt.1");
    await memory.update("project.1", "task.1", (current) => ({ ...current, flowId: "flow.1", attempts: [provenance("attempt.1")], acts: actsOf("attempt.1") }));
    await over(owner, "attempt.1");
    // A later attempt opens: the acts it carries are the first's until it makes its own.
    opened(owner, "attempt.2");
    await memory.update("project.1", "task.1", (current) => ({ ...current, attempts: [...current.attempts, provenance("attempt.2")] }));
    await held.settled();
    expect(holds(owner, "attempt.1")).toEqual(HELD("attempt.1"));
    await memory.update("project.1", "task.1", (current) => ({ ...current, acts: actsOf("attempt.2") }));
    await held.settled();
    expect(holds(owner, "attempt.1")).toEqual(NOTHING);
    await over(owner, "attempt.2");
    expect(holds(owner, "attempt.2")).toEqual(HELD("attempt.2"));
    // The person forgets the task.
    await memory.remove("project.1", "task.1");
    await held.settled();
    expect(holds(owner, "attempt.2")).toEqual(NOTHING);
  });

  it("t1131 finding 10: one still at work when a later attempt took its place keeps its own until its work is over, and its task then lets it go", async () => {
    const owner = {};
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    const held = AutomationStudioAnswerFirstHeldEvidence.of(owner);
    const added = async (attemptId: string): Promise<void> => {
      opened(owner, attemptId);
      await memory.update("project.1", "task.1", (current) => ({ ...current, flowId: "flow.1", attempts: [...current.attempts, provenance(attemptId)] }));
    };
    await added("attempt.1");
    await added("attempt.2");
    await held.settled();
    expect(holds(owner, "attempt.1")).toEqual(HELD("attempt.1"));
    await over(owner, "attempt.1");
    await added("attempt.3");
    await held.settled();
    expect(holds(owner, "attempt.1")).toEqual(NOTHING);
    expect(holds(owner, "attempt.2")).toEqual(HELD("attempt.2"));
  });

  it("t1131 finding 10: an attempt taken back, which tried nothing, leaves nothing, and the one before it is the task's again", async () => {
    const owner = {};
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    const held = AutomationStudioAnswerFirstHeldEvidence.of(owner);
    opened(owner, "attempt.1");
    await memory.update("project.1", "task.1", (current) => ({ ...current, flowId: "flow.1", attempts: [provenance("attempt.1")], acts: actsOf("attempt.1") }));
    await over(owner, "attempt.1");
    opened(owner, "attempt.2");
    await memory.update("project.1", "task.1", (current) => ({ ...current, attempts: [...current.attempts, provenance("attempt.2")] }));
    await memory.update("project.1", "task.1", (current) => ({ ...current, attempts: current.attempts.filter((each) => each.attemptId !== "attempt.2") }));
    await over(owner, "attempt.2");
    await held.settled();
    expect(holds(owner, "attempt.2")).toEqual(NOTHING);
    expect(holds(owner, "attempt.1")).toEqual(HELD("attempt.1"));
    expect(await memory.attemptLocation("project.1", "attempt.2")).toBeUndefined();
  });

  it("t1131 finding 10: the execution of one caller's scope keeps its own while another's goes on, until it achieves its task", async () => {
    const owner = {};
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    const held = AutomationStudioAnswerFirstHeldEvidence.of(owner);
    const act = { id: "act.1", state: "landed" as const } as unknown as AutomationStudioAnswerFirstTaskActs["data"]["acts"][number];
    const scoped = (attemptId: string, done: boolean): AutomationStudioAnswerFirstTaskActs => ({ ...actsOf(attemptId), data: { ...actsOf(attemptId).data, acts: [done ? { ...act, doneInAchieved: true } : act] } });
    opened(owner, "attempt.a");
    await memory.update("project.1", "task.1", (current) => ({ ...current, flowId: "flow.1", attempts: [provenance("attempt.a")], actsByScope: { a: scoped("attempt.a", false) } }));
    await over(owner, "attempt.a");
    opened(owner, "attempt.b");
    await memory.update("project.1", "task.1", (current) => ({ ...current, attempts: [...current.attempts, provenance("attempt.b")], acts: actsOf("attempt.b") }));
    await held.settled();
    expect(holds(owner, "attempt.a")).toEqual(HELD("attempt.a"));
    await memory.update("project.1", "task.1", (current) => ({ ...current, actsByScope: { ...current.actsByScope, a: scoped("attempt.a", true) } }));
    await held.settled();
    expect(holds(owner, "attempt.a")).toEqual(NOTHING);
  });

  it("B-5: an attempt that achieved its task and carries no act to a later one ends all it held with its work, and leaves no file", async () => {
    const owner = {};
    const store = automationStudioAnswerFirstAttemptStoreOf(owner, PORTS);
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    // One file is made first, so the directory is there to be counted in.
    opened(owner, "attempt.before");
    await over(owner, "attempt.before");
    const files = readdirSync(ownDirectory()).length;
    for (let at = 0; at < 20; at += 1) {
      const attemptId = `attempt.done.${at}`;
      opened(owner, attemptId);
      await memory.update("project.1", `task.${at}`, (current) => ({ ...current, flowId: "flow.1", attempts: [provenance(attemptId)] }));
      await store.save("project.1", "flow.1", achievedRecord(attemptId));
      // As an achieved ending leaves the task's memory: the attempt's own record, in which no act stood.
      await memory.update("project.1", `task.${at}`, (current) => ({ ...current, acts: actsOf(attemptId) }));
      expect(holds(owner, attemptId)).toEqual(HELD(attemptId));
      await over(owner, attemptId);
      expect(holds(owner, attemptId)).toEqual(NOTHING);
      expect(automationStudioAnswerFirstTrailsOf(owner).of(attemptId, CARRIED)).toEqual([NOT_HELD]);
    }
    expect(readdirSync(ownDirectory())).toHaveLength(files);
    expect(AutomationStudioAnswerFirstHeldEvidence.of(owner).inMemory()).toEqual({ trail: 20, before: 0, act_evidence: 0 });
  });

  it("B-5: one that achieved its task and whose acts a later attempt carries keeps the reading from before them and what they landed with", async () => {
    const owner = {};
    const store = automationStudioAnswerFirstAttemptStoreOf(owner, PORTS);
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    opened(owner, "attempt.1");
    await memory.update("project.1", "task.1", (current) => ({ ...current, flowId: "flow.1", attempts: [provenance("attempt.1")] }));
    await store.save("project.1", "flow.1", achievedRecord("attempt.1"));
    await memory.update("project.1", "task.1", (current) => ({ ...current, acts: { ...actsOf("attempt.1"), data: { ...actsOf("attempt.1").data, acts: [{ ...STOOD, doneInAchieved: true }] } } }));
    await over(owner, "attempt.1");
    expect(holds(owner, "attempt.1")).toEqual(HELD("attempt.1"));
    expect(automationStudioAnswerFirstTrailsOf(owner).of("attempt.1", CARRIED)).toEqual([NOT_HELD]);
  });

  it("B-5: an execution of a caller's scope that achieved its task ends all it held, and one that did not finish keeps it to be carried on", async () => {
    const owner = {};
    const store = automationStudioAnswerFirstAttemptStoreOf(owner, PORTS);
    const memory = automationStudioAnswerFirstTaskMemoryOf(owner, PORTS);
    const scoped = (attemptId: string, done: boolean): AutomationStudioAnswerFirstTaskActs => ({ ...actsOf(attemptId), data: { ...actsOf(attemptId).data, acts: [done ? { ...STOOD, doneInAchieved: true } : STOOD] } });
    opened(owner, "attempt.done");
    await memory.update("project.1", "task.1", (current) => ({ ...current, flowId: "flow.1", attempts: [provenance("attempt.done")] }));
    await store.save("project.1", "flow.1", achievedRecord("attempt.done"));
    await memory.update("project.1", "task.1", (current) => ({ ...current, acts: scoped("attempt.done", true), actsByScope: { a: scoped("attempt.done", true) } }));
    await over(owner, "attempt.done");
    expect(holds(owner, "attempt.done")).toEqual(NOTHING);
    // One that ran out of budget is no achieved attempt: whatever its record says, it may be carried on.
    opened(owner, "attempt.waits");
    await memory.update("project.1", "task.2", (current) => ({ ...current, flowId: "flow.1", attempts: [provenance("attempt.waits")], acts: actsOf("attempt.waits") }));
    await over(owner, "attempt.waits");
    expect(holds(owner, "attempt.waits")).toEqual(HELD("attempt.waits"));
    expect(automationStudioAnswerFirstTrailsOf(owner).of("attempt.waits", CARRIED)).toHaveLength(1);
  });

  it("B-11: a trail put away comes back with its source owner and the original inputs beside its entries, so it goes on as the journal it was", async () => {
    const owner = {};
    const journal = automationStudioAnswerFirstTrailsOf(owner);
    const trail = opened(owner, "attempt.1");
    const sourceOwner = journal.sourceOwner(trail);
    expect(sourceOwner).toBeDefined();
    // An entry whose finding could not be projected yet keeps the input it was made from beside it.
    const input = { source: "call" as const, definitionId: "site.read", evidence: { rows: [{ title: "Clockmaking" }] }, asked: undefined };
    const entry: AutomationStudioResultTrailStep = { callId: "c2", did: "site.read", judgeEvidence: { version: 1, missing: ["judge_evidence.projector_missing"], withheld: false } };
    AutomationStudioJudgeEvidenceRetry.remember(entry, input);
    trail.push(entry);
    journal.checkpoint(trail, {}, { judgeEvidenceVersion: 1, deniedEvidenceKeys: [] });
    await over(owner, "attempt.1");
    expect(AutomationStudioAnswerFirstHeldEvidence.of(owner).inMemory()).toEqual({ trail: 0, before: 0, act_evidence: 0 });
    expect(automationStudioAnswerFirstLiveAttemptsOf(owner).claim("attempt.1")).toBe(true);
    const carried = journal.of("attempt.1", CARRIED);
    expect(carried).not.toBe(trail);
    expect(carried).toEqual(trail);
    expect(journal.sourceOwner(carried)).toBe(sourceOwner);
    // The store's proof of a recovered journal is taken again, as it is from a trail that never left memory.
    journal.recovered(carried, { recoveredReceipt: "receipt.1", revision: 3 });
    expect(carried.at(-1)).toMatchObject({ did: "core.judge_journal_recovered" });
    // And the entry is projected again from the input it was made from, exactly as it was kept.
    const given: unknown[] = [];
    const projected = AutomationStudioJudgeEvidenceRetry.finding(carried[1]!, { version: 1, missing: ["judge_evidence.projector_missing"], withheld: false }, {
      deniedEvidenceKeys: [],
      projectJudgeEvidence: (from) => {
        given.push(from);
        return { role: "data", evidence: { titles: 1 } };
      }
    });
    expect(given).toEqual([input]);
    expect(Object.hasOwn(given[0] as object, "asked")).toBe(true);
    expect(projected).toMatchObject({ role: "data", evidence: { titles: 1 }, missing: [], history: [{ codes: ["judge_evidence.projector_missing"], by: "original-source" }] });
  });

  it("B-11: a trail that was put away and whose file is gone is said to be that, never told as a restart", async () => {
    const owner = {};
    const before = new Set(readdirSync(ownDirectory()));
    opened(owner, "attempt.1");
    await over(owner, "attempt.1");
    for (const name of readdirSync(ownDirectory()).filter((each) => !before.has(each))) rmSync(path.join(ownDirectory(), name));
    const lost = automationStudioAnswerFirstTrailsOf(owner).of("attempt.1", CARRIED);
    expect(lost).toHaveLength(1);
    expect(lost[0]).toMatchObject({ did: "core.earlier_calls_not_held", outcome: "not_held", found: expect.stringContaining("in a file that is no longer there or can no longer be opened") });
    expect(lost[0]!.found).not.toContain("restarted");
    // One this Core never held is still told as that.
    expect(automationStudioAnswerFirstTrailsOf(owner).of("attempt.never", CARRIED)[0]).toMatchObject({ found: expect.stringContaining("restarted") });
  });
});
