// When an attempt waits for a client, and how a round its client leaves ends: after a call that comes back to none,
// whatever that call answered. A call made with none connected is the call's own to wait out, as for any target (t1142).
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../../runtime/llm/index.ts";
import { AutomationStudioAnswerFirstClientLeft, automationStudioAnswerFirstClientMissing, automationStudioAnswerFirstClientsOf, automationStudioAnswerFirstClientWatch, automationStudioAnswerFirstLeftAnswers, automationStudioAnswerFirstStepsNeedClient, automationStudioAnswerFirstWaitsAtStart, type AutomationRuntimeClients } from "../index.ts";

const CONNECT = "Connect a Kiosk client, then carry this on.";
function presence(connected = true): AutomationRuntimeClients & { here: boolean } {
  const held = { connect: CONNECT, here: connected, connected: () => held.here };
  return held;
}
const step = (actionId: string, disposition = "kept"): AutomationStudioFlowDraftStep => ({ position: 1, iteration: 1, actionId, input: {}, disposition, effect: "mutate", proposes: true } as unknown as AutomationStudioFlowDraftStep);
type Execute = Parameters<ReturnType<typeof automationStudioAnswerFirstClientWatch>["executeTool"]>[0];
type Answer = AutomationStudioLlmEvidenceToolExecutionResult;
const call: Parameters<Execute>[0] = { callId: "call-1", toolId: "core.run_node", value: {} };
const DONE: Answer = { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true };
/** An executor that answers `answer` once `during` has happened. */
const answering = (answer: Answer, during: () => void = () => undefined): Execute => async () => {
  during();
  return answer;
};

describe("whether an attempt has a client to act through", () => {
  it("never waits for a runtime that needs none, and waits for one that has none connected", () => {
    expect(automationStudioAnswerFirstClientMissing({})).toBe(false);
    expect(automationStudioAnswerFirstClientMissing({ clients: presence(true) })).toBe(false);
    expect(automationStudioAnswerFirstClientMissing({ clients: presence(false) })).toBe(true);
  });

  it("reads the clients off the runtime's evidence binding, and nothing from a runtime that names none", () => {
    const clients = presence();
    expect(automationStudioAnswerFirstClientsOf({ owner: {}, binding: { clients } })).toBe(clients);
    expect(automationStudioAnswerFirstClientsOf({ owner: {}, binding: {} })).toBeUndefined();
    expect(automationStudioAnswerFirstClientsOf({ owner: {}, binding: undefined })).toBeUndefined();
  });

  it("needs one only for a Flow with a step the runtime runs against its target", () => {
    const binding = { runsNodes: { runnable: ["kiosk.tap"] } };
    expect(automationStudioAnswerFirstStepsNeedClient([step("kiosk.tap"), step("builtin.data.filter")], binding)).toBe(true);
    expect(automationStudioAnswerFirstStepsNeedClient([step("builtin.data.filter")], binding)).toBe(false);
    expect(automationStudioAnswerFirstStepsNeedClient([step("kiosk.tap", "dropped")], binding)).toBe(false);
    expect(automationStudioAnswerFirstStepsNeedClient([step("anything")], {})).toBe(true);
  });

  it("waits at the start for a Flow that acts through the client, and for rounds there is money for, and for nothing else", () => {
    const at = (clients: AutomationRuntimeClients, steps: AutomationStudioFlowDraftStep[] | undefined, ceilingUsd: number) => ({
      clients, route: steps ? { kind: "use", saved: { steps } } : { kind: "build" }, input: { binding: { runsNodes: { runnable: ["kiosk.tap"] } }, creation: { purse: { ceilingUsd } } }
    }) as unknown as Parameters<typeof automationStudioAnswerFirstWaitsAtStart>[0];
    const gone = presence(false);
    expect(automationStudioAnswerFirstWaitsAtStart(at(gone, [step("kiosk.tap")], 0), true)).toBe(true);
    expect(automationStudioAnswerFirstWaitsAtStart(at(gone, [step("builtin.data.filter")], 1), true)).toBe(false);
    expect(automationStudioAnswerFirstWaitsAtStart(at(gone, undefined, 1), true)).toBe(true);
    expect(automationStudioAnswerFirstWaitsAtStart(at(gone, undefined, 0), true)).toBe(false);
    expect(automationStudioAnswerFirstWaitsAtStart(at(gone, [step("builtin.data.filter")], 1), false)).toBe(true);
    expect(automationStudioAnswerFirstWaitsAtStart(at(presence(true), [step("kiosk.tap")], 1), true)).toBe(false);
  });
});

describe("a round its client leaves", () => {
  it("leaves a call made with none connected to meet that itself, and ends when it comes back to none", async () => {
    const clients = presence(false);
    const watch = automationStudioAnswerFirstClientWatch({ clients });
    // The environment refuses it before anything is sent, and waits for a client as for any target it acts on.
    const refused: Answer = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "environment.no_client" }, effectApplied: false };
    let made = 0;
    await expect(watch.executeTool(answering(refused, () => { made += 1; }))(call)).resolves.toBe(refused);
    expect(made).toBe(1);
    expect(watch.signal.aborted).toBe(true);
    expect(() => watch.checkpoint()).toThrow(AutomationStudioAnswerFirstClientLeft);
  });

  it("goes on where the client its call was made without came back while the call waited for it (t1142)", async () => {
    const clients = presence(false);
    const watch = automationStudioAnswerFirstClientWatch({ clients });
    await expect(watch.executeTool(answering(DONE, () => { clients.here = true; }))(call)).resolves.toBe(DONE);
    expect(watch.signal.aborted).toBe(false);
    expect(() => watch.checkpoint()).not.toThrow();
  });

  it("ends after the call its client left in, with that call's own answer or throw kept", async () => {
    const clients = presence(true);
    const answered = automationStudioAnswerFirstClientWatch({ clients });
    const answer: Answer = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "environment.no_client" }, effectApplied: false };
    await expect(answered.executeTool(answering(answer, () => { clients.here = false; }))(call)).resolves.toBe(answer);
    expect(answered.signal.aborted).toBe(true);

    clients.here = true;
    const threw = automationStudioAnswerFirstClientWatch({ clients });
    const gone = answering(DONE, () => {
      clients.here = false;
      throw new Error("the session is gone");
    });
    await expect(threw.executeTool(gone)(call)).rejects.toThrow("the session is gone");
    expect(threw.signal.aborted).toBe(true);
  });

  it("goes on past a call its client dropped and came back in", async () => {
    const clients = presence(true);
    const watch = automationStudioAnswerFirstClientWatch({ clients });
    const dropped = answering(DONE, () => {
      clients.here = false;
      clients.here = true;
    });
    await watch.executeTool(dropped)(call);
    expect(watch.signal.aborted).toBe(false);
    expect(() => watch.checkpoint()).not.toThrow();
  });
});

describe("an act its client went away in", () => {
  const answerOf = (more: Partial<Answer> = {}): Answer => ({ kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "timed_out" }, effectApplied: false, resultCode: "kiosk.pay.timed_out", ...more });
  const through = async (answer: Answer, leaves: boolean) => {
    const clients = presence(true);
    return await automationStudioAnswerFirstLeftAnswers(() => ({ clients }), answering(answer, () => { clients.here = !leaves; }))(call);
  };

  it("is told as one that may have landed, unless its answer says nothing was done or that it took effect", async () => {
    expect(await through(answerOf(), true)).toMatchObject({ resultReason: "outcome_uncertain" });
    const unacted = answerOf({ failure: { category: "action_failed", code: "x", retryable: true, effect: "unacted" } });
    expect(await through(unacted, true)).toBe(unacted);
    const landed = answerOf({ effectApplied: true });
    expect(await through(landed, true)).toBe(landed);
  });

  it("is told as it answered while its client stays", async () => {
    const answer = answerOf();
    expect(await through(answer, false)).toBe(answer);
  });
});
