// The conversation port with the person-needed handler chain installed (I4): a handler that gets a
// person-only check past answers it in the thread, through the host's `answerAsk`, exactly where
// and how a person's Continue is written, and the run goes on with the thread's answer.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AutomationStudioConversationAsk } from "../../conversations/index.ts";
import { automationStudioProcessNeedHandlers } from "../../handlers/index.ts";
import {
  AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION,
  automationStudioConversationParkingPort,
  automationStudioPersonHoldAskDraft,
  automationStudioPersonNeededAsk,
  automationStudioPersonNeededAskDraft,
  type AutomationStudioAsk,
  type AutomationStudioConversationParkingHost
} from "../index.ts";

const PROJECT_ID = "project.one";
const SUBJECT = { kind: "run", id: "run.7" } as const;
const CHECK: AutomationStudioAsk = automationStudioPersonNeededAsk({ ...automationStudioPersonNeededAskDraft({}), askId: "check.1" }, { stage: "execution" });

/** A thread of one ask per id, answered once, waking whoever waits on it. */
function threadHost() {
  const asks = new Map<string, AutomationStudioConversationAsk>();
  const listeners = new Map<string, Set<() => void>>();
  const answerAsk = vi.fn(async (input: { projectId: string; askId: string; kind: "choice" | "grant" | "deny" | "text"; value?: string | undefined; actorId?: string | undefined }) => {
    const ask = asks.get(input.askId);
    if (!ask) throw new Error("ask.not_found");
    if (ask.status !== "pending") throw new Error("ask.already_answered");
    const answered: AutomationStudioConversationAsk = { ...ask, status: "answered", answer: { askId: input.askId, answeredAt: 7, kind: input.kind, value: input.value ?? null, actorId: input.actorId ?? null } };
    asks.set(input.askId, answered);
    for (const listener of [...(listeners.get(input.askId) ?? [])]) listener();
    return answered;
  });
  const host: AutomationStudioConversationParkingHost = {
    writerFor: () => ({
      projectId: PROJECT_ID,
      subject: SUBJECT,
      conversationId: async () => "conversation.1",
      say: async () => { throw new Error("not used"); },
      ask: async (request) => {
        const input = request.ask!;
        asks.set(input.askId, {
          askId: input.askId, conversationId: "conversation.1", turnId: "turn.1", kind: input.kind, status: "pending", parks: input.parks,
          timeoutMs: input.timeoutMs ?? null, onTimeout: input.onTimeout ?? null, options: input.options ? [...input.options] : null, routes: input.routes ?? null,
          consequences: input.consequences ? [...input.consequences] : null, missing: input.missing ? [...input.missing] : null, control: input.control ?? null, permissionRequest: null, createdAt: 1, answer: null
        });
        return { turnId: "turn.1", conversationId: "conversation.1", ordinal: 1, author: "automation", createdAt: 1, text: request.text, actorId: null, ask: null, attachment: null };
      },
      askPermission: async () => { throw new Error("not used"); }
    }),
    getAsk: async ({ askId }) => asks.get(askId) ?? null,
    expireAsk: async ({ askId }) => asks.get(askId)!,
    onAskSettled: (askId, listener) => {
      const set = listeners.get(askId) ?? new Set<() => void>();
      listeners.set(askId, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    answerAsk
  };
  return { host, answerAsk };
}

const removals: Array<() => void> = [];
afterEach(() => {
  for (const remove of removals.splice(0)) remove();
});

describe("the conversation port with handlers", () => {
  it("writes a handler's answer to a person-only check in the thread, as the person's Continue would be", async () => {
    const handle = vi.fn(async () => ({ outcome: "resolved" as const }));
    removals.push(automationStudioProcessNeedHandlers().register({ id: "solver", kinds: ["person_check"], handle }, { deadlineMs: 60_000 }));
    const { host, answerAsk } = threadHost();
    const port = automationStudioConversationParkingPort({ host, projectId: PROJECT_ID, subject: SUBJECT, pollIntervalMs: 600_000 });

    await port.open(CHECK);
    const answer = await port.awaitAnswer!(CHECK, {});

    expect(answerAsk).toHaveBeenCalledWith({ projectId: PROJECT_ID, askId: CHECK.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, actorId: "handler:solver" });
    expect(answer).toMatchObject({ askId: CHECK.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, actorId: "handler:solver" });
    expect(handle).toHaveBeenCalledWith(expect.objectContaining({ needId: CHECK.askId, run: { runId: "run.7", fluxNodeRunId: null } }), expect.anything());
  });

  it("never offers a hold ask to a handler", async () => {
    const handle = vi.fn(async () => ({ outcome: "resolved" as const }));
    removals.push(automationStudioProcessNeedHandlers().register({ id: "solver", kinds: ["person_check"], handle }, { deadlineMs: 60_000 }));
    const { host, answerAsk } = threadHost();
    const port = automationStudioConversationParkingPort({ host, projectId: PROJECT_ID, subject: SUBJECT, pollIntervalMs: 600_000 });
    const hold = automationStudioPersonNeededAsk(automationStudioPersonHoldAskDraft({ holdId: "hold.1", text: "Hand it back to continue." }), { stage: "execution" });

    await port.open(hold);
    const waiting = port.awaitAnswer!(hold, {});
    await host.answerAsk!({ projectId: PROJECT_ID, askId: hold.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, actorId: "user.person" });

    expect(await waiting).toMatchObject({ actorId: "user.person" });
    expect(handle).not.toHaveBeenCalled();
    expect(answerAsk).toHaveBeenCalledTimes(1);
  });
});
