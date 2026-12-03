// An achieved ending's done mark against the act record's own writes (t1124, `../run-acts/act-writes.ts`, `../attempt/remember.ts`).
// The record writes its whole self to the Flow's store and the task's memory on each change, and the draft's save names its acts
// by their steps after the ending's first flush, so that write can still be on its way when the ending keeps the mark. Here each
// write is held at the Flow's own store, where a loaded disk held it, and let go once the ending has begun. Its subjects are the
// writer (`../run-acts/`), the ending (`../attempt/`) and the task's memory (`../task-memory/`), so it lives here.
import { describe, expect, it } from "vitest";
import { AutomationStudioAttemptActRecord, type AutomationStudioAttemptActCall, type AutomationStudioAttemptActRecordData } from "../../../../../runtime/answer-first/act-record/index.ts";
import { AutomationStudioProjectPaths } from "../../paths/index.ts";
import { automationStudioAnswerFirstRemember, type AutomationStudioAnswerFirstAttemptRun, type AutomationStudioAnswerFirstRoundsEnding } from "../attempt/index.ts";
import { automationStudioAnswerFirstActWrites } from "../run-acts/index.ts";
import { AutomationStudioAnswerFirstTaskMemoryStore } from "../task-memory/index.ts";

const SCOPE = "execution.first";
const PROJECTS = { ensureProjectStructure: async () => undefined } as unknown as ConstructorParameters<typeof AutomationStudioAnswerFirstTaskMemoryStore>[1];
const CALL: AutomationStudioAttemptActCall = { callId: "call.1", actionId: "domain.add", parameters: { target: { handle: "h1" } }, consequences: ["modify_existing"], stage: "exploration" };
const LANDED = { effectApplied: true, words: { what: "Added", where: "On the page" } };
const ENDED = { label: "unverified" as const, candidateId: undefined, stated: [], spend: { calls: 0, usd: 0 }, atMs: 1 };
const named = (step: string) => [{ callId: "call.1", step, forms: [{ actionId: CALL.actionId, parameters: CALL.parameters }] }];

async function turns(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** An attempt whose record is written by the attempt's own writer, each write held at the Flow's store while `hold` is set. */
function attempt() {
  const memory = new AutomationStudioAnswerFirstTaskMemoryStore(new AutomationStudioProjectPaths(undefined), PROJECTS);
  const gate: { hold?: Promise<void>; open?: () => void; reached?: Promise<true>; arrive?: (reached: true) => void } = {};
  const flowStore: { saved: AutomationStudioAttemptActRecordData[]; save: (projectId: string, flowId: string, data: AutomationStudioAttemptActRecordData) => Promise<void> } = {
    saved: [],
    save: async (_projectId, _flowId, data) => {
      if (gate.hold) {
        gate.arrive?.(true);
        await gate.hold;
      }
      flowStore.saved.push(structuredClone(data));
    }
  };
  const actWrites = automationStudioAnswerFirstActWrites({ acts: flowStore, memory, projectId: "p1", flowId: "f1", taskId: "t1", attemptId: "a1", scope: SCOPE, setAside: undefined });
  const record = new AutomationStudioAttemptActRecord({ persist: actWrites.persist });
  const run = {
    input: { projectId: "p1", flowId: "f1", caller: { actScope: SCOPE } }, taskId: "t1", attemptId: "a1", ordinal: 1, steps: [], startedWith: [], askedAgain: false,
    route: { kind: "build" }, completion: { state: {} }, record, actWrites, result: { processingDeclaration: () => undefined }, memory, store: { saveProvenWhole: async () => undefined }
  } as unknown as AutomationStudioAnswerFirstAttemptRun;
  const holdWrites = () => {
    gate.hold = new Promise((resolve) => { gate.open = resolve; });
    gate.reached = new Promise((resolve) => { gate.arrive = resolve; });
  };
  const openWrites = () => {
    gate.open?.();
    delete gate.hold;
  };
  const gateReached = (): Promise<true> => gate.reached ?? Promise.reject(new Error("No write is held."));
  /** The first act as each copy now holds it: the task's scope slot, its latest slot, and the Flow's store. */
  const kept = async () => {
    const task = await memory.get("p1", "t1", { scoped: true });
    return { scoped: task?.actsByScope?.[SCOPE]?.data.acts[0], latest: task?.acts?.data.acts[0], flow: flowStore.saved.at(-1)?.acts[0] };
  };
  const remember = (ending: AutomationStudioAnswerFirstRoundsEnding) => automationStudioAnswerFirstRemember(run, ending, ENDED);
  return { record, remember, holdWrites, openWrites, gateReached, kept };
}

describe("an achieved ending's done mark", () => {
  it("is kept on every copy after a write of the record that was still on its way when the ending began", async () => {
    const { record, remember, holdWrites, openWrites, gateReached, kept } = attempt();
    record.settled(CALL, LANDED);
    await record.flushed(); // The ending's first flush.
    holdWrites();
    expect(record.calls.stepsOf(named("node:add"))).toBe(1); // The draft's save, after it.
    // The ending stores its draft and attempt before it remembers: by then that write has gone out and waits at the Flow's store.
    expect(await Promise.race([gateReached(), turns(20).then(() => false)])).toBe(true);
    const remembering = remember("achieved");
    await Promise.race([remembering, turns(20)]);
    openWrites();
    expect(await remembering).toEqual({ ok: true });
    await record.flushed();
    const { scoped, latest, flow } = await kept();
    expect(scoped).toMatchObject({ state: "landed", steps: ["node:add"], doneInAchieved: true });
    expect(latest?.doneInAchieved).toBe(true);
    expect(flow).toMatchObject({ steps: ["node:add"], doneInAchieved: true });
  });

  it("is on the Flow's store's copy too when no write was on its way", async () => {
    const { record, remember, kept } = attempt();
    record.settled(CALL, LANDED);
    await record.flushed();
    expect((await kept()).flow?.doneInAchieved).toBeUndefined();
    expect(await remember("achieved")).toEqual({ ok: true });
    const { scoped, latest, flow } = await kept();
    expect(scoped?.doneInAchieved).toBe(true);
    expect(latest?.doneInAchieved).toBe(true);
    expect(flow?.doneInAchieved).toBe(true);
  });

  it("stays on a write of the record asked after the ending", async () => {
    const { record, remember, kept } = attempt();
    record.settled(CALL, LANDED);
    expect(await remember("achieved")).toEqual({ ok: true });
    expect((await kept()).scoped?.doneInAchieved).toBe(true);
    expect(record.calls.stepsOf(named("node:add"))).toBe(1);
    await record.flushed();
    const { scoped, latest, flow } = await kept();
    expect(scoped).toMatchObject({ steps: ["node:add"], doneInAchieved: true });
    expect(latest?.doneInAchieved).toBe(true);
    expect(flow).toMatchObject({ steps: ["node:add"], doneInAchieved: true });
  });

  it("is on no copy when the attempt did not end achieved", async () => {
    const { record, remember, kept } = attempt();
    record.settled(CALL, LANDED);
    expect(await remember("budget_out")).toEqual({ ok: true });
    expect(record.calls.stepsOf(named("node:add"))).toBe(1);
    await record.flushed();
    const { scoped, latest, flow } = await kept();
    expect(scoped).toMatchObject({ steps: ["node:add"] });
    expect(scoped?.doneInAchieved).toBeUndefined();
    expect(latest?.doneInAchieved).toBeUndefined();
    expect(flow?.doneInAchieved).toBeUndefined();
  });
});
