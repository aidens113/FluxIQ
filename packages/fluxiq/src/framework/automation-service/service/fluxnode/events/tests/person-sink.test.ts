// The person sink's wait under a run's personWaitMs (W3, t899): a developer's value governs over the
// expiry an ask carries (Core's default); with none given, the nearer deadline still wins.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationStudioAsk } from "../../../../../../runtime/automation-parking/index.ts";
import type { AutomationStudioConversationAsk, AutomationStudioConversationAutomationTurnRequest, AutomationStudioConversationTurn } from "../../../../../../runtime/conversations/index.ts";
import { AutomationStudioLlmModelPacing } from "../../../../../../runtime/models/retry/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../../../runtime/run-overrides/index.ts";
import { bindAutomationStudioServerSettings } from "../../../../../../runtime/run-settings/index.ts";
import { AutomationStudioHeldRunAllowance } from "../../../../run-control/index.ts";
import { FluxNodeRun } from "../../fluxnode-run.ts";
import { fluxNodePersonSink, type FluxNodePersonConversation } from "../person-sink.ts";

const ASK = { askId: "ask.1", kind: "choice", text: "Complete the check.", options: [{ id: "done", label: "Continue" }] } as unknown as AutomationStudioAsk;

function setup(waitMs: number) {
  const run = new FluxNodeRun("run.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => 1_000);
  return { run, sink: fluxNodePersonSink(run, waitMs, () => 1_000) };
}
const waitUntilOf = (run: FluxNodeRun) => (run.eventsAfter(0).find((event) => event.type === "person_needed") as { waitUntil: number } | undefined)?.waitUntil;
afterEach(() => bindAutomationStudioServerSettings({}));

describe("the person sink's wait", () => {
  it("reads deadlines.personWaitMs from the file/server settings layer", async () => {
    bindAutomationStudioServerSettings({ values: { "deadlines.personWaitMs": 45 }, from: "fluxiq.settings.json" });
    const { run, sink } = setup(600_000);
    await sink.answer!(ASK, { expiresAtMs: 1_010 });
    expect(waitUntilOf(run)).toBe(1_045);
  });
  it("holds to the nearer deadline without a frame, as before", async () => {
    const { run, sink } = setup(600_000);
    await sink.answer!(ASK, { expiresAtMs: 1_030 });
    expect(waitUntilOf(run)).toBe(1_030);
  });

  it("lets a run's personWaitMs outlast the default expiry its ask carries, and still waits for the person", async () => {
    const { run, sink } = setup(60);
    const started = Date.now();
    const answered = await runWithAutomationStudioRunOverrides({ deadlines: { personWaitMs: 60 } }, () => sink.answer!(ASK, { expiresAtMs: 1_010 }));
    expect(answered).toBeUndefined();
    expect(waitUntilOf(run)).toBe(1_060);
    expect(Date.now() - started).toBeGreaterThanOrEqual(40);
  });

  it("gives two concurrent runs their own wait", async () => {
    const a = setup(20);
    const b = setup(600_000);
    await Promise.all([
      runWithAutomationStudioRunOverrides({ deadlines: { personWaitMs: 20 } }, () => a.sink.answer!(ASK, { expiresAtMs: 1_005 })),
      b.sink.answer!(ASK, { expiresAtMs: 1_040 })
    ]);
    expect(waitUntilOf(a.run)).toBe(1_020);
    expect(waitUntilOf(b.run)).toBe(1_040);
  });
});

/** A check whose answer is always Continue and which is always still there: what each question waited before it was put. */
async function stubborn(given: { questions: number; byPerson: boolean; thinksMs?: number }) {
  let clock = 1_000;
  const waits: number[] = [];
  const run = new FluxNodeRun("run.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => clock);
  const sink = fluxNodePersonSink(run, 600_000, () => clock);
  const pacing = new AutomationStudioLlmModelPacing({ sleep: async (ms) => {
    waits.push(ms);
    clock += ms;
  } });
  await AutomationStudioLlmModelPacing.within(pacing, async () => {
    for (let standing = 0; standing < given.questions; standing += 1) {
      const answering = sink.answer!(ASK, standing === 0 ? {} : { standing } as Parameters<NonNullable<typeof sink.answer>>[1]);
      await vi.waitFor(() => expect(run.state().waitingEventIds).toHaveLength(1));
      clock += given.thinksMs ?? 0;
      expect(run.answer({ type: "person_answer", eventId: run.state().waitingEventIds![0]!, outcome: "done" }, given.byPerson)).toBeUndefined();
      expect(await answering).toMatchObject({ kind: "choice" });
    }
  });
  return { waits, asked: run.eventsAfter(0).length };
}

describe("a check that stays after each answer", () => {
  it("t1131 H-5: is put again at the one wait schedule's pace where a program answers at once, and the asking never ends for it", async () => {
    const { waits, asked } = await stubborn({ questions: 12, byPerson: false });
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000, 60_000]);
    expect(asked).toBe(12);
  });

  it("t1131 H-5: is put again at once where a person answers", async () => {
    expect(await stubborn({ questions: 12, byPerson: true })).toEqual({ waits: [], asked: 12 });
  });

  it("t1131 H-5: counts the time a program took to answer, so one that asked somebody is not made to wait again", async () => {
    expect((await stubborn({ questions: 5, byPerson: false, thinksMs: 5_000 })).waits).toEqual([3_000]);
    expect((await stubborn({ questions: 8, byPerson: false, thinksMs: 90_000 })).waits).toEqual([]);
  });

  it("t1131 H-5: the wait ends with the run's work", async () => {
    let clock = 1_000;
    const run = new FluxNodeRun("run.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => clock);
    const sink = fluxNodePersonSink(run, 600_000, () => clock);
    const first = sink.answer!(ASK, {});
    run.answer({ type: "person_answer", eventId: run.state().waitingEventIds![0]!, outcome: "done" });
    await first;
    const stop = new AbortController();
    const again = sink.answer!(ASK, { standing: 40, signal: stop.signal } as Parameters<NonNullable<typeof sink.answer>>[1]);
    run.stop("Stopped.");
    stop.abort();
    expect(await again).toBeUndefined();
  });
});

/** A host's allowance for a held run, and whether it took its place back. */
function host(ms: number) {
  const took = { back: 0 };
  return { took, within: <T>(work: () => Promise<T>) => AutomationStudioHeldRunAllowance.within(new AutomationStudioHeldRunAllowance(ms, () => { took.back += 1; }), work) };
}

describe("a question on a host that others wait for", () => {
  it("t1131 H-3: gives the place back after the host's allowance, however long the program set, and tells the program that time", async () => {
    const { run, sink } = setup(600_000);
    const shared = host(40);
    const answered = await shared.within(() => runWithAutomationStudioRunOverrides({ deadlines: { personWaitMs: 600_000 } }, () => sink.answer!(ASK, {})));
    expect(answered).toBeUndefined();
    expect(shared.took.back).toBe(1);
    expect(waitUntilOf(run)).toBe(1_040);
  });

  it("t1131 H-3: waits nobody answered add up to the allowance, however short each one the program set", async () => {
    let clock = 1_000;
    const run = new FluxNodeRun("run.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => clock);
    const sink = fluxNodePersonSink(run, 10, () => clock);
    const shared = host(25);
    const ask = async () => {
      const answering = shared.within(() => sink.answer!(ASK, {}));
      clock += 10;
      return await answering;
    };
    await ask();
    await ask();
    expect(shared.took.back).toBe(0);
    await ask();
    expect(shared.took.back).toBe(1);
  });

  it("t1131 H-3: a program's answers that leave the check standing count on, and a person's answer starts over", async () => {
    let clock = 1_000;
    const run = new FluxNodeRun("run.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => clock);
    const sink = fluxNodePersonSink(run, 600_000, () => clock);
    const shared = host(100);
    const pacing = new AutomationStudioLlmModelPacing({ sleep: async (ms) => { clock += ms; } });
    const ask = async (standing: number, byPerson: boolean) => {
      const answering = AutomationStudioLlmModelPacing.within(pacing, () => shared.within(() => sink.answer!(ASK, standing === 0 ? {} : { standing } as Parameters<NonNullable<typeof sink.answer>>[1])));
      await vi.waitFor(() => expect(run.state().waitingEventIds).toHaveLength(1));
      clock += 60;
      run.answer({ type: "person_answer", eventId: run.state().waitingEventIds![0]!, outcome: "done" }, byPerson);
      await answering;
    };
    await ask(0, true);
    await ask(1, true);
    await ask(2, false);
    expect(shared.took.back).toBe(0);
    const told = run.eventsAfter(0).length;
    // The program's time is spent by its pace: nothing more is asked, and the place goes back.
    expect(await AutomationStudioLlmModelPacing.within(pacing, () => shared.within(() => sink.answer!(ASK, { standing: 3 } as Parameters<NonNullable<typeof sink.answer>>[1])))).toBeUndefined();
    expect(shared.took.back).toBe(1);
    expect(run.eventsAfter(0)).toHaveLength(told);
  });

  it("t1131 H-3: a Stop, an answer, and a question the work does not wait for, give nothing back; nor does a local host", async () => {
    const shared = host(30);
    const stopped = setup(600_000);
    const stopping = shared.within(() => stopped.sink.answer!(ASK, {}));
    stopped.run.stop("Stopped.");
    expect(await stopping).toBeUndefined();

    const said = setup(600_000);
    const answering = shared.within(() => said.sink.answer!(ASK, {}));
    said.run.answer({ type: "person_answer", eventId: said.run.state().waitingEventIds![0]!, outcome: "done" });
    expect(await answering).toMatchObject({ kind: "choice" });

    const aside = setup(60);
    expect(await shared.within(() => aside.sink.answer!({ ...ASK, parks: false }, {}))).toBeUndefined();
    expect(waitUntilOf(aside.run)).toBe(1_060);

    const local = setup(60);
    expect(await local.sink.answer!(ASK, {})).toBeUndefined();
    expect(waitUntilOf(local.run)).toBe(1_060);
    expect(shared.took.back).toBe(0);
  });
});

describe("chat conversation persistence when person_needed waits", () => {
  type TurnRequest = Pick<AutomationStudioConversationAutomationTurnRequest, "conversationId" | "text" | "ask">;
  function stubAsk(askId: string, status: AutomationStudioConversationAsk["status"], answer: AutomationStudioConversationAsk["answer"]): AutomationStudioConversationAsk {
    return {
      askId,
      conversationId: "conv.1",
      turnId: "turn.1",
      kind: "choice",
      parks: true,
      timeoutMs: null,
      onTimeout: null,
      options: null,
      routes: null,
      consequences: [],
      missing: [],
      control: null,
      permissionRequest: null,
      status,
      createdAt: 1_000,
      answer
    };
  }
  it("posts the person_needed ask turn into the thread immediately and wakes run.answer when the person answers in chat", async () => {
    const posted: TurnRequest[] = [];
    const expired: string[] = [];
    const listeners = new Map<string, Set<() => void>>();
    let storedStatus: AutomationStudioConversationAsk["status"] = "pending";
    let storedAnswer: AutomationStudioConversationAsk["answer"] = null;
    const conversations: FluxNodePersonConversation["conversations"] = {
      appendAutomationTurn: async (input) => {
        posted.push({ conversationId: input.conversationId, text: input.text, ask: input.ask });
        return {} as AutomationStudioConversationTurn;
      },
      onAskSettled: (askId, listener) => {
        const set = listeners.get(askId) ?? new Set<() => void>();
        set.add(listener);
        listeners.set(askId, set);
        return () => {
          set.delete(listener);
        };
      },
      getAsk: async (input) => stubAsk(input.askId, storedStatus, storedAnswer),
      expireAsk: async (input) => {
        expired.push(input.askId);
        return stubAsk(input.askId, "expired", null);
      }
    };
    const run = new FluxNodeRun("run.chat.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => 1_000);
    const checkAsk = {
      askId: "ask.person",
      kind: "choice",
      parks: true,
      text: "FluxIQ needs you: complete the check, then press Continue.",
      options: [{ id: "person_done", label: "Continue", route: null }, { id: "person_stop", label: "Stop", route: "failed" }]
    } as unknown as AutomationStudioAsk;
    const sink = fluxNodePersonSink(run, 60_000, () => 1_000, { conversations, projectId: "p", flowId: "f", conversationId: "conv.1" });
    const answering = sink.answer!(checkAsk, {});
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.conversationId).toBe("conv.1");
    expect(posted[0]!.text).toContain("complete the check");
    expect(posted[0]!.ask!.askId).toBe("run.chat.1:run.chat.1.e1");

    storedStatus = "answered";
    storedAnswer = { askId: posted[0]!.ask!.askId, answeredAt: 1_001, kind: "choice", value: "person_done", actorId: "user.1" };
    for (const listener of listeners.get(posted[0]!.ask!.askId) ?? []) listener();

    expect(await answering).toMatchObject({ kind: "choice", value: "person_done" });
    expect(expired).toEqual([]);
  });

  it("expires the posted chat ask cleanly when person_needed times out without an answer", async () => {
    const posted: TurnRequest[] = [];
    const expired: string[] = [];
    const conversations: FluxNodePersonConversation["conversations"] = {
      appendAutomationTurn: async (input) => {
        posted.push({ conversationId: input.conversationId, text: input.text, ask: input.ask });
        return {} as AutomationStudioConversationTurn;
      },
      onAskSettled: () => () => undefined,
      getAsk: async (input) => stubAsk(input.askId, "pending", null),
      expireAsk: async (input) => {
        expired.push(input.askId);
        return stubAsk(input.askId, "expired", null);
      }
    };
    const run = new FluxNodeRun("run.chat.2", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => 1_000);
    const sink = fluxNodePersonSink(run, 25, () => 1_000, { conversations, projectId: "p", flowId: "f", conversationId: "conv.2" });
    expect(await sink.answer!(ASK, {})).toBeUndefined();
    expect(posted).toHaveLength(1);
    expect(expired).toEqual([posted[0]!.ask!.askId]);
  });
});
