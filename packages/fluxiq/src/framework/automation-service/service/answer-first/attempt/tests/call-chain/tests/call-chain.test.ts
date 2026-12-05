// The chain under an attempt's permission gate: a reset never reaches the domain, a repeat of an
// act that landed never reaches it either, rows come from the answer alone, and the first lasting
// act reads its witness before it is sent. A call admitted where it sends its act keeps all of it, and one refused
// there is no step and in no trail.
import { describe, expect, it } from "vitest";
import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import { automationStudioAnswerFirstResultFeed } from "../../../../result-feed/index.ts";
import { automationStudioAnswerFirstTrailsOf } from "../../../../trail/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../../../runtime/flow-authoring/draft/index.ts";
import type { JsonObject } from "../../../../../../../../core/index.ts";
import { AutomationStudioAttemptActRecord } from "../../../../../../../../runtime/answer-first/act-record/index.ts";
import type { AutomationStudioLlmActAdmission, AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../../../../runtime/llm/index.ts";
import type { AutomationStudioResultTrailStep } from "../../../../../../../../runtime/result-verification/index.ts";
import { automationStudioAnswerFirstCallChain } from "../../../call-chain.ts";

function chain(storageFails = false) {
  const events: string[] = [];
  const stored: JsonObject[] = [];
  const counts = { stepped: 0, answered: 0 };
  const trail: AutomationStudioResultTrailStep[] = [];
  const execute = automationStudioAnswerFirstCallChain({
    domain: async (call): Promise<AutomationStudioLlmEvidenceToolExecutionResult> => {
      events.push(`domain:${call.toolId}`);
      if (call.toolId === "refuse") return { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "no" }, effectApplied: false };
      return { kind: "llm_evidence_tool_execution", evidence: { ok: true, read: { extracted: [{ name: "Ada" }] } }, effectApplied: true, draft: { effect: "mutate" } };
    },
    record: new AutomationStudioAttemptActRecord(),
    sink: {
      fromCall: async (call, answer) => {
        stored.push({ toolId: call.toolId, kind: answer.kind });
        return storageFails ? { rows: [], invalidCount: 0, truncated: false, failure: { code: "answer_first.rows_not_stored" } } : undefined;
      }
    },
    witnesses: {
      beforeFirstLastingAct: async () => {
        events.push("witness");
        return { kind: "unread", note: { side: "before", code: "answer_first.witness_unread" } };
      }
    },
    readRowsKey: "read.extracted",
    describe: undefined,
    stepped: () => { counts.stepped += 1; },
    answered: () => { counts.answered += 1; },
    trailed: (step) => { trail.push(step); }
  });
  return { execute, events, stored, counts, trail };
}

const PRESS = { callId: "press", toolId: "press", value: { target: { handle: "t1" }, consequences: ["delete"] } };

describe("the attempt's call chain", () => {
  it("refuses a reset before anything is sent", async () => {
    const { execute, events, counts } = chain();
    const answer = await execute({ callId: "reset", toolId: "core.run_node", value: { node: "n", replay: "reset", from: {} } });
    expect(answer).toMatchObject({ resultCode: "answer_first.no_reset", effectApplied: false });
    expect(events).toEqual([]);
    expect(counts.stepped).toBe(0);
    // It says what was not done and what to do, and blames nothing on the task.
    const said = String(((answer as AutomationStudioLlmEvidenceToolExecutionResult).evidence as JsonObject).instruction);
    expect(said).toMatch(/nothing was sent and nothing changed/u);
    expect(said).toMatch(/Carry on from here/u);
    expect(said).not.toMatch(/task/u);
  });

  it("reads the witness before the first lasting act, tells the sink the answer, and refuses the same act again", async () => {
    const { execute, events, stored, counts } = chain();
    await execute(PRESS);
    expect(events).toEqual(["witness", "domain:press"]);
    expect(stored).toEqual([{ toolId: "press", kind: "llm_evidence_tool_execution" }]);
    expect(counts).toEqual({ stepped: 1, answered: 1 });
    const again = await execute({ ...PRESS, callId: "press.again" });
    expect(again).toMatchObject({ resultCode: "attempt.act_already_done" });
    expect(events.filter((event) => event === "domain:press")).toHaveLength(1);
  });

  // t963: the judge sees everything the attempt did, so every call that reached the domain is handed on, in order, with its answer.
  it("hands every call that reached the domain on as a trail step, in order, with its whole answer, and none the gates refused", async () => {
    const { execute, trail } = chain();
    await execute({ callId: "look", toolId: "look", value: { node: "page.look", query: "Ada" } });
    await execute({ callId: "reset", toolId: "core.run_node", value: { node: "n", replay: "reset", from: {} } });
    await execute({ callId: "no", toolId: "refuse", value: { reason: "first words" } });
    await execute(PRESS);
    await execute({ ...PRESS, callId: "press.again" });
    expect(trail).toEqual([
      { callId: "look", did: "page.look", asked: { query: "Ada" }, outcome: "answered", found: { ok: true, read: { extracted: [{ name: "Ada" }] } } },
      { callId: "no", did: "refuse", asked: { reason: "first words" }, outcome: "no", found: { ok: false, code: "no" } },
      { callId: "press", did: "press", asked: { target: { handle: "t1" }, consequences: ["delete"] }, outcome: "answered", found: { ok: true, read: { extracted: [{ name: "Ada" }] } } }
    ]);
  });

  it("does not take a refused answer for having arrived", async () => {
    const { execute, counts } = chain();
    await execute({ callId: "no", toolId: "refuse", value: { reason: "first words" } });
    await execute({ callId: "no.2", toolId: "refuse", value: { reason: "other words" } });
    expect(counts).toEqual({ stepped: 2, answered: 0 });
  });

  it("tells the model when capture fails while preserving the domain's applied-act receipt", async () => {
    const { execute, events } = chain(true);
    const answer = await execute(PRESS);
    expect(answer).toMatchObject({ effectApplied: true, evidence: { resultNote: expect.stringContaining("answer_first.rows_not_stored") } });
    expect(answer).toMatchObject({ evidence: { resultNote: expect.stringContaining("did not enter the result") } });
    expect(await execute({ ...PRESS, callId: "retry" })).toMatchObject({ resultCode: "attempt.act_already_done" });
    expect(events.filter((event) => event === "domain:press")).toHaveLength(1);
  });
});

const ROWS = [{ title: "Original", amount: 2 }];
const SCHEMA: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "title", label: "Title", valueType: "string" }, { id: "amount", label: "Amount", valueType: "number" }] };
const VALUE = { node: "fixture.read", parameters: { read: { fields: { title: ".title", amount: ".amount" } } } };

function fixture() {
  const journal = automationStudioAnswerFirstTrailsOf({});
  const trail = journal.of("attempt", { carriedOn: false, askedAgain: false });
  const feed = automationStudioAnswerFirstResultFeed({ instructionText: "List records", readRowsKey: "read.extracted", sourceRecorded: (refs, call) => journal.sourceRecorded(trail, refs, call) });
  const execute = automationStudioAnswerFirstCallChain({ domain: async () => ({ kind: "llm_evidence_tool_execution", evidence: { read: { extracted: ROWS, listKey: "records", place: "page=1" } }, effectApplied: false, draft: { effect: "observe" } }), record: new AutomationStudioAttemptActRecord(), result: feed, sink: { fromCall: async () => ({ rows: ROWS, schema: SCHEMA, datasetId: "actual.dataset", invalidCount: 0, truncated: false }) }, witnesses: { beforeFirstLastingAct: async () => ({ kind: "unread", note: { side: "before", code: "answer_first.witness_unread" } }) }, readRowsKey: "read.extracted", describe: undefined, stepped: () => undefined, answered: () => undefined, judgeEvidence: { judgeEvidenceVersion: 1, deniedEvidenceKeys: [] }, trailed: (step) => { trail.push(step); } });
  const step: AutomationStudioFlowDraftStep = { id: "kept.read", callId: "same.id", position: 1, iteration: 1, disposition: "kept", proposes: true, effect: "observe", input: VALUE, toolId: "core.run_node", actionId: "fixture.read" };
  return { journal, trail, feed, execute, step };
}

describe("actual result producer occurrence origins", () => {
  it("stamps the authoritative source tuple before the call's checkpoint", async () => {
    const f = fixture();
    f.feed.expect({ kind: "add", position: 1, intermediate: false });
    await f.execute({ callId: "same.id", toolId: "core.run_node", value: VALUE });
    expect(f.trail[0]?.judgeSources).toEqual(f.feed.sourceRefs("same.id"));
    expect(f.trail[0]?.judgeSources).toHaveLength(1);
    const checkpoint = f.journal.checkpoint(f.trail, {}, { judgeEvidenceVersion: 1, deniedEvidenceKeys: [] })!;
    expect(checkpoint.trail[0]?.judgeSources).toEqual(f.feed.sourceRefs("same.id"));
  });

  it("keeps the exact forward call object until passed assigns its canonical page", async () => {
    const f = fixture();
    await f.execute({ callId: "same.id", toolId: "core.run_node", value: { ...VALUE, replay: "verify" } });
    expect(f.trail[0]?.judgeSources).toBeUndefined();
    f.feed.passed(f.step, [f.step], { effectApplied: false, evidence: {} });
    expect(f.trail[0]?.judgeSources).toEqual(f.feed.sourceRefs("same.id"));
    expect(f.trail[0]?.judgeSources).toHaveLength(1);
  });

  it("never gives an older unstamped occurrence a later reused call id's authority", async () => {
    const f = fixture();
    await f.execute({ callId: "same.id", toolId: "core.run_node", value: { ...VALUE, replay: "verify" } });
    expect(f.trail[0]?.judgeSources).toBeUndefined();
    f.feed.expect({ kind: "add", position: 1, intermediate: false });
    await f.execute({ callId: "same.id", toolId: "core.run_node", value: VALUE });
    expect(f.trail[0]?.judgeSources).toBeUndefined();
    expect(f.trail[1]?.judgeSources).toHaveLength(1);
    const checkpoint = f.journal.checkpoint(f.trail, {}, { judgeEvidenceVersion: 1, deniedEvidenceKeys: [] })!;
    const reopened = automationStudioAnswerFirstTrailsOf({}).of("attempt", { carriedOn: true, askedAgain: false, judgeEvidence: JSON.parse(JSON.stringify(checkpoint)) });
    expect(reopened[0]?.judgeSources).toBeUndefined();
    expect(reopened[1]?.judgeSources).toEqual(f.trail[1]?.judgeSources);
  });
});

type Answer = AutomationStudioLlmEvidenceToolExecutionResult;
type Asks = Parameters<AutomationStudioLlmActAdmission>[0];
const FORM: JsonObject = { selector: "#renew-card", element: { label: "Renew card" } };
const TAB: JsonObject = { selector: "#tab", element: { label: "Tab" } };

function atSend(options: { asks?: (callId: string) => Asks; throws?: (callId: string) => boolean; atSend?: boolean; says?: JsonObject } = {}) {
  const events: string[] = [];
  const counts = { stepped: 0, answered: 0 };
  const trail: AutomationStudioResultTrailStep[] = [];
  const stored: string[] = [];
  const targets = options.says === undefined ? undefined : { read: () => undefined, same: () => false, matches: () => false, row: (row: JsonObject) => row, rowNodes: () => [], item: () => undefined, stands: () => false, consequences: () => ["move_money" as const] };
  const execute = automationStudioAnswerFirstCallChain({
    domain: async (call): Promise<Answer> => {
      const admitAct = (call as { admitAct?: AutomationStudioLlmActAdmission }).admitAct;
      if (options.atSend !== false) {
        const told = await admitAct!(options.asks?.(call.callId) ?? { parameters: FORM, consequences: ["modify_existing"] });
        if (!told.admitted) return told.answer;
      }
      events.push(`sent:${call.callId}`);
      if (options.throws?.(call.callId)) throw new Error("the socket went away");
      return { kind: "llm_evidence_tool_execution", evidence: { ok: true, pageChanged: true }, effectApplied: true, draft: { actionId: "library.press", effect: "mutate", ranWith: { parameters: FORM } } };
    },
    record: new AutomationStudioAttemptActRecord({ persist: async () => { events.push("written"); }, ...(targets ? { targets } : {}) }),
    sink: {
      fromCall: async (call) => {
        stored.push(call.callId);
        return undefined;
      }
    },
    witnesses: {
      beforeFirstLastingAct: async () => {
        events.push("witness");
        return { kind: "unread", note: { side: "before", code: "answer_first.witness_unread" } };
      }
    },
    readRowsKey: undefined,
    describe: undefined,
    ...(options.atSend === false ? {} : { admitsAtSend: () => true }),
    stepped: () => { counts.stepped += 1; },
    answered: () => { counts.answered += 1; },
    trailed: (step) => { trail.push(step); }
  });
  return { execute, events, counts, trail, stored };
}

const press = (callId: string, consequences: string[] = []) => ({ callId, toolId: "core.run_node", value: { node: "library.press", parameters: { target: { handle: callId } }, consequences } });

describe("the before witness", () => {
  it("is read before the first act that only its target says lasts, and before that act is written and sent", async () => {
    const { execute, events } = atSend({ asks: (id) => (id === "tab" ? { parameters: TAB, consequences: [] } : { parameters: FORM, consequences: ["modify_existing"] }) });
    await execute(press("tab"));
    expect(events).toEqual(["sent:tab", "written"]);
    await execute(press("renew"));
    expect(events.slice(2, 5)).toEqual(["witness", "written", "sent:renew"]);
  });

  it("is read before a call admitted before it is handed over that only the environment says lasts", async () => {
    const { execute, events } = atSend({ atSend: false, says: {} });
    await execute(press("pay"));
    expect(events.slice(0, 3)).toEqual(["witness", "written", "sent:pay"]);
  });

  it("is not read for a call that is refused", async () => {
    const { execute, events } = atSend();
    await execute(press("renew"));
    await execute(press("again", ["modify_existing"]));
    expect(events.filter((event) => event === "witness")).toHaveLength(1);
  });
});

describe("a call refused where it would be sent", () => {
  it("is no step, stores no rows and is in no trail, and its answer is the record's", async () => {
    const { execute, counts, trail, stored } = atSend();
    await execute(press("renew"));
    expect(await execute(press("again"))).toMatchObject({ resultCode: "attempt.act_already_done" });
    expect(counts).toEqual({ stepped: 1, answered: 1 });
    expect(stored).toEqual(["renew"]);
    expect(trail.map(({ callId }) => callId)).toEqual(["renew"]);
  });

  it("and one that throws after it was admitted is a step", async () => {
    const { execute, counts } = atSend({ throws: () => true });
    await expect(execute(press("renew"))).rejects.toThrow("the socket went away");
    expect(counts).toEqual({ stepped: 1, answered: 0 });
  });
});
