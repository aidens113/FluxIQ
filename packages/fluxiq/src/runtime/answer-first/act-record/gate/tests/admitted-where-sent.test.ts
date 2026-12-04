// A call whose domain says it is admitted where it sends its act: nothing is admitted, begun or held before it is
// handed over, it asks with the form it is sent in and the classes it was gated on, and what it settles as comes from
// what it was gated on and what it answered.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmActAdmission, AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../llm/index.ts";
import { AutomationStudioAttemptActRecord, automationStudioAttemptActGate, automationStudioAttemptActSeed, parseAutomationStudioAttemptActRecordData, type AutomationStudioAttemptActForeseen, type AutomationStudioAttemptActRecordData } from "../../index.ts";

const PRESS = "library.press";
const FORM: JsonObject = { selector: "#renew-card", element: { tag: "button", label: "Renew card" } };
type Call = { callId: string; toolId: string; value: JsonObject };
type Answer = AutomationStudioLlmEvidenceToolExecutionResult;
type Sent = Parameters<AutomationStudioLlmActAdmission>[0];
type Outcome = Answer | Error | (() => Promise<Answer>);

const press = (callId: string, over: JsonObject = {}): Call => ({ callId, toolId: "core.run_node", value: { node: PRESS, parameters: { target: { handle: `t-${callId}` } }, consequences: [], ...over } });
const answered = (over: Partial<Answer> = {}): Answer => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, pageChanged: true }, effectApplied: true, draft: { actionId: PRESS, effect: "mutate", proposes: true, ranWith: { node: PRESS, parameters: FORM, consequences: ["modify_existing"] } }, ...over });
const nothing: Answer = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "client_away" }, effectApplied: false };
const asked: Sent = { parameters: FORM, consequences: ["modify_existing"] };
const look: Call = { callId: "look", toolId: "core.run_node", value: { node: "library.look", parameters: {}, consequences: [] } };

/** An attempt whose domain sends a press only once it is admitted there; what it asks with, and what comes of it, by call. */
function attempt(options: { seed?: AutomationStudioAttemptActRecordData; foresee?: AutomationStudioAttemptActForeseen; persist?: (data: AutomationStudioAttemptActRecordData) => Promise<void>; asks?: (callId: string) => readonly Sent[]; outcome?: (callId: string) => Outcome; beforeSend?: (act: { lasting: boolean }) => Promise<void> } = {}) {
  const written: AutomationStudioAttemptActRecordData[] = [];
  const events: string[] = [];
  const record = new AutomationStudioAttemptActRecord({
    ...(options.seed ? { seed: options.seed } : {}),
    persist: async (data) => {
      await options.persist?.(data);
      written.push(JSON.parse(JSON.stringify(data)) as AutomationStudioAttemptActRecordData);
      events.push("written");
    }
  });
  const sent: string[] = [];
  const answers: Awaited<ReturnType<AutomationStudioLlmActAdmission>>[] = [];
  let late: AutomationStudioLlmActAdmission | undefined;
  const beforeSend = async (_call: Call, act: { lasting: boolean }) => {
    await options.beforeSend?.(act);
    events.push(`before:${act.lasting}`);
  };
  const execute = automationStudioAttemptActGate<Call, Answer>({
    record,
    admitsAtSend: ({ value }) => value.node === PRESS,
    ...(options.foresee ? { foresee: () => options.foresee } : {}),
    ...(options.beforeSend ? { beforeSend } : {}),
    executeTool: async (call, admitAct) => {
      events.push(`handed:${call.callId}`);
      if (call.value.node === "library.look") return { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: false, draft: { actionId: "library.look", effect: "observe", proposes: false } };
      late = admitAct;
      // The client was away when the call was handed over, and is back now.
      await Promise.resolve();
      for (const act of options.asks?.(call.callId) ?? [asked]) {
        const told = await admitAct!(act);
        answers.push(told);
        if (!told.admitted) return told.answer;
      }
      sent.push(call.callId);
      events.push(`sent:${call.callId}`);
      const outcome = options.outcome?.(call.callId) ?? answered();
      if (outcome instanceof Error) throw outcome;
      return typeof outcome === "function" ? await outcome() : outcome;
    }
  });
  return { record, written, sent, events, answers, execute: async (call: Call) => await execute(call) as Answer, late: () => late! };
}

/** The attempt that carries on from what was last written, as a file gives it back. */
function carriedOn(written: readonly AutomationStudioAttemptActRecordData[]): AutomationStudioAttemptActRecordData {
  const read = parseAutomationStudioAttemptActRecordData(written.at(-1));
  if (!read.ok) throw new Error(read.issues.join(", "));
  const seed = automationStudioAttemptActSeed({ data: read.data });
  if (!seed) throw new Error("Nothing was carried on.");
  return seed;
}

describe("a call handed over while its client is away", () => {
  it("is held to what an earlier attempt landed, once it knows what it acts on: nothing is sent", async () => {
    const first = attempt();
    await first.execute(press("a"));
    expect(first.sent).toEqual(["a"]);
    const next = attempt({ seed: carriedOn(first.written) });
    const answer = await next.execute(press("b"));
    expect(answer).toMatchObject({ resultCode: "attempt.act_already_done", effectApplied: false, targetsUnchanged: true, draft: { actionId: PRESS } });
    expect(answer.evidence).not.toHaveProperty("ok");
    expect(next.sent).toEqual([]);
    expect(next.record.acts().map(({ state }) => state)).toEqual(["landed"]);
  });

  it("is refused a repeat of it whatever the repeat itself declares", async () => {
    const first = attempt();
    await first.execute(press("a"));
    const next = attempt({ seed: carriedOn(first.written), asks: () => [{ parameters: FORM, consequences: [] }] });
    expect((await next.execute(press("b"))).resultCode).toBe("attempt.act_already_done");
    expect(next.sent).toEqual([]);
  });

  it("is refused in a pass of a forward run too, as a refusal its walker reads", async () => {
    const first = attempt();
    await first.execute(press("a"));
    const next = attempt({ seed: carriedOn(first.written) });
    const pass = press("b", { replay: "step", parameters: { target: { handle: "t9" } } });
    expect(await next.execute(pass)).toMatchObject({ resultCode: "attempt.act_already_done", evidence: { ok: false } });
    expect(next.sent).toEqual([]);
  });

  it("is not held by what was read off the call before it was handed over", async () => {
    const done = attempt();
    await done.execute(press("a"));
    const other: Sent = { parameters: { selector: "#close", element: { tag: "button", label: "Close" } }, consequences: ["modify_existing"] };
    const next = attempt({ seed: carriedOn(done.written), foresee: { parameters: FORM }, asks: () => [other] });
    await next.execute(press("b"));
    expect(next.sent).toEqual(["b"]);
  });
});

describe("what is on the record", () => {
  it("is nothing before the call asks, and the act with the classes it was gated on before it is sent", async () => {
    const { execute, events, written, record } = attempt({ asks: () => [{ parameters: FORM, consequences: ["move_money"] }], outcome: () => answered({ draft: { actionId: PRESS, effect: "mutate", proposes: true, ranWith: { parameters: FORM, consequences: ["move_money"] } } }) });
    await execute(press("a"));
    expect(events.slice(0, 3)).toEqual(["handed:a", "written", "sent:a"]);
    expect(written[0]!.acts).toEqual([expect.objectContaining({ state: "may_have_landed", classes: ["move_money"] })]);
    expect(record.acts()).toMatchObject([{ state: "landed", classes: ["move_money"] }]);
  });

  it("is the form the act was sent in, when its answer never comes: the next attempt never makes it again, before a look or after", async () => {
    let reached = () => undefined as void;
    const sending = new Promise<void>((resolve) => { reached = resolve; });
    const first = attempt({
      outcome: () => () => {
        reached();
        return new Promise<Answer>(() => undefined);
      }
    });
    void first.execute(press("a"));
    await sending;
    const next = attempt({ seed: carriedOn(first.written) });
    expect((await next.execute(press("b"))).resultCode).toBe("attempt.act_effect_unknown");
    expect(next.sent).toEqual([]);
    await next.execute(look);
    expect((await next.execute(press("c"))).resultCode).toBe("attempt.act_effect_unknown");
    expect(next.sent).toEqual([]);
  });

  it("is an act that may have happened when the call throws after it began, and nothing when it throws before it asked", async () => {
    const thrown = attempt({ outcome: () => new Error("the socket went away") });
    await expect(thrown.execute(press("a", { consequences: ["modify_existing"] }))).rejects.toThrow("the socket went away");
    expect(thrown.record.acts()).toMatchObject([{ state: "may_have_landed", classes: ["modify_existing"] }]);
    const unasked = attempt({ asks: () => [], outcome: () => new Error("no client") });
    await expect(unasked.execute(press("a", { consequences: ["modify_existing"] }))).rejects.toThrow("no client");
    expect(unasked.record.acts()).toEqual([]);
    expect(unasked.written).toEqual([]);
  });

  it("is withdrawn when the act began and its answer says it did nothing, and may then be made", async () => {
    const { execute, record, sent, written } = attempt({ outcome: (id) => (id === "a" ? nothing : answered()) });
    await execute(press("a"));
    expect(record.acts()).toEqual([]);
    expect(written.at(-1)!.acts).toEqual([]);
    await execute(press("b"));
    expect(sent).toEqual(["a", "b"]);
    expect(record.acts()).toMatchObject([{ state: "landed" }]);
  });

  it("is nothing of a call that never asked and did nothing, whatever it declared, and stands as it did beside one refused", async () => {
    const { execute, record, written } = attempt({ asks: (id) => (id === "idle" ? [] : [asked]), outcome: (id) => (id === "idle" ? nothing : answered()) });
    await execute(press("idle", { consequences: ["delete"] }));
    expect(record.acts()).toEqual([]);
    expect(written).toEqual([]);
    await execute(press("a"));
    const stood = record.data();
    await execute(press("b"));
    expect(record.data()).toEqual(stood);
  });

  it("keeps an act whose answer never came held when a later call of it was never sent", async () => {
    const idle: Answer = { ...nothing, draft: { actionId: PRESS, effect: "mutate", proposes: false, ranWith: { parameters: FORM, consequences: ["modify_existing"] } } };
    const { execute, sent } = attempt({ asks: (id) => (id === "idle" ? [] : [asked]), outcome: (id) => (id === "a" ? new Error("the socket went away") : id === "idle" ? idle : answered()) });
    const same = { parameters: { target: { handle: "t1" } } };
    await expect(execute(press("a", same))).rejects.toThrow();
    expect((await execute(press("b", same))).resultCode).toBe("attempt.act_effect_unknown");
    await execute(look);
    await execute(press("idle", same));
    expect((await execute(press("c", same))).resultCode).toBe("attempt.act_effect_unknown");
    expect(sent).toEqual(["a", "idle"]);
  });

  it("settles with the classes it was gated on and those its answer states, never those guessed before it was handed over", async () => {
    const ranWith = (consequences: string[]) => answered({ draft: { actionId: PRESS, effect: "mutate", proposes: true, ranWith: { parameters: FORM, consequences } } });
    const both = attempt({ outcome: () => ranWith(["modify_existing", "send_or_publish"]) });
    await both.execute(press("a", { consequences: ["delete"] }));
    expect([...both.record.acts()[0]!.classes].sort()).toEqual(["modify_existing", "send_or_publish"]);
    const unasked = attempt({ asks: () => [], outcome: () => ranWith(["move_money"]) });
    await unasked.execute(press("a", { consequences: ["delete"] }));
    expect(unasked.record.acts()).toMatchObject([{ classes: ["move_money"], state: "landed" }]);
  });
});

describe("the admission", () => {
  it("answers the same when asked again in one call, and begins once", async () => {
    const { execute, answers, written, sent } = attempt({ asks: () => [asked, asked, asked] });
    await execute(press("a"));
    expect(answers).toEqual([{ admitted: true }, { admitted: true }, { admitted: true }]);
    expect(sent).toEqual(["a"]);
    expect(written.filter(({ acts }) => acts[0]?.state === "may_have_landed")).toHaveLength(1);
  });

  it("is refused, and refuses the same again, once another call landed the act", async () => {
    const { execute, sent, late } = attempt();
    await execute(press("a"));
    const told = await execute(press("b"));
    expect(told.resultCode).toBe("attempt.act_already_done");
    expect(sent).toEqual(["a"]);
    expect(await late()(asked)).toMatchObject({ admitted: false });
  });

  it("lets one of two calls at once through", async () => {
    const { execute, sent } = attempt({ beforeSend: async () => { await Promise.resolve(); } });
    const codes = (await Promise.all([execute(press("a")), execute(press("b"))])).map(({ resultCode }) => resultCode);
    expect(sent).toEqual(["a"]);
    expect(codes).toContain("attempt.act_effect_unknown");
  });

  it("refuses a call whose record cannot be written: nothing is sent, and it may be tried again", async () => {
    let failing = true;
    const { execute, sent, record } = attempt({ persist: async () => { if (failing) throw new Error("disk full"); } });
    expect(await execute(press("a"))).toMatchObject({ resultCode: "attempt.act_not_recorded", effectApplied: false, targetsUnchanged: true, evidence: { ok: false } });
    expect(sent).toEqual([]);
    expect(record.acts()).toEqual([]);
    failing = false;
    await execute(press("b"));
    expect(sent).toEqual(["b"]);
  });

  it("refuses a call nobody waits for any more", async () => {
    const { execute, late, record } = attempt({ asks: () => [], outcome: () => nothing });
    await execute(press("a"));
    expect(await late()(asked)).toMatchObject({ admitted: false, answer: { resultCode: "attempt.act_not_recorded" } });
    expect(record.acts()).toEqual([]);
    const admitted = attempt({ outcome: () => nothing });
    await admitted.execute(press("a"));
    expect(admitted.answers).toEqual([{ admitted: true }]);
    expect(await admitted.late()(asked)).toMatchObject({ admitted: false, answer: { resultCode: "attempt.act_not_recorded" } });
  });

  it("is told before the act is sent whether it lasts, for a call that is let through", async () => {
    const { execute, events } = attempt({ beforeSend: async () => undefined, asks: (id) => [id === "plain" ? { parameters: { selector: "#tab", element: { label: "Tab" } }, consequences: [] } : asked], outcome: (id) => (id === "plain" ? nothing : answered()) });
    await execute(press("plain"));
    await execute(press("a"));
    await execute(press("again"));
    expect(events.filter((event) => event !== "written")).toEqual(["handed:plain", "before:false", "sent:plain", "handed:a", "before:true", "sent:a", "handed:again"]);
    expect(events.indexOf("before:true")).toBeLessThan(events.indexOf("written"));
  });

  it("is never handed to a call whose domain does not say it asks there: that one is admitted before it is handed over", async () => {
    const record = new AutomationStudioAttemptActRecord();
    const handed: unknown[] = [];
    const execute = automationStudioAttemptActGate<Call, Answer>({ record, foresee: () => ({ parameters: FORM }), executeTool: async (_call, admitAct) => (handed.push(admitAct), answered()) });
    await execute(press("a", { consequences: ["modify_existing"] }));
    expect(await execute(press("b", { consequences: ["modify_existing"] }))).toMatchObject({ resultCode: "attempt.act_already_done" });
    expect(handed).toEqual([undefined]);
  });
});
