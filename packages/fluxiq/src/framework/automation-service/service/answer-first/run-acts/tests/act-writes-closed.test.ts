// No act record write lands once Core has closed (t1125, `../act-writes.ts`): the next Core may already be reading the
// same files, so a write asked after that is refused, and changes neither the Flow's copy nor the task's.

import { describe, expect, it } from "vitest";
import { AutomationStudioAttemptActRecord, type AutomationStudioAttemptActCall, type AutomationStudioAttemptActRecordData } from "../../../../../../runtime/answer-first/act-record/index.ts";
import { AutomationStudioProjectPaths } from "../../../paths/index.ts";
import { AutomationStudioAnswerFirstTaskMemoryStore } from "../../task-memory/index.ts";
import { automationStudioAnswerFirstActWrites } from "../index.ts";

const PROJECTS = { ensureProjectStructure: async () => undefined } as unknown as ConstructorParameters<typeof AutomationStudioAnswerFirstTaskMemoryStore>[1];
const CALL: AutomationStudioAttemptActCall = { callId: "call.1", actionId: "domain.renew", parameters: { target: { handle: "h1" } }, consequences: ["modify_existing"], stage: "exploration" };

describe("act record writes once Core has closed", () => {
  it("lands while open, and is refused after, leaving both copies as they were", async () => {
    const memory = new AutomationStudioAnswerFirstTaskMemoryStore(new AutomationStudioProjectPaths(undefined), PROJECTS);
    const saved: AutomationStudioAttemptActRecordData[] = [];
    const flow = { save: async (_projectId: string, _flowId: string, data: AutomationStudioAttemptActRecordData) => { saved.push(structuredClone(data)); } };
    let closed = false;
    const writes = automationStudioAnswerFirstActWrites({ acts: flow, memory, projectId: "p1", flowId: "f1", taskId: "t1", attemptId: "a1", scope: undefined, setAside: undefined, closed: () => closed });
    const record = new AutomationStudioAttemptActRecord({ persist: writes.persist });

    await expect(record.begun(CALL, { what: "Renew" })).resolves.toBe("on_record");
    expect(saved.at(-1)?.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);
    expect((await memory.get("p1", "t1"))?.acts?.data.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);

    closed = true;
    record.settled(CALL, { effectApplied: true, words: { what: "Renew", where: "On the account" } });
    await expect(record.flushed()).rejects.toThrow(/Core had closed/u);
    expect(saved).toHaveLength(1);
    expect(saved.at(-1)?.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);
    expect((await memory.get("p1", "t1"))?.acts?.data.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);
  });
});
