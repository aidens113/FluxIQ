// @fluxiq-test-group real-sql
// A Core that closes while an attempt is pressing a lasting act (t1125, `../../../service.ts` `close()`,
// `../attempt-in-flight/`). The target holds the press open and never answers, as a client that went away does.
// Close must still finish, and it must not leave the attempt running behind it: once it returns, nothing of
// the closed service reaches the target or the act record again. The act's outcome is on the record as one that
// may have landed, said plainly; the attempt's caller is told it waits to be carried on, as the next Core reads its
// row; and the next Core's attempt at the same task does not press it again blind.
// Through the real service and a scripted model, at a lending library. Provider-free.

import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioService } from "../../../service.ts";
import { automationStudioAnswerFirstInterruptedView } from "../interrupted/index.ts";
import { complete, RENEW_CARD, runNode, type FakeLibraryFault } from "./fake-library.ts";
import { laterAttempts, readLoans } from "./later-attempts.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const CARD_TASK = "List every loan on my library account and renew the card.";
const pressCard = (callId: string) => runNode(callId, RENEW_CARD, {}, ["modify_existing"], { add: true });

/** The card's press lands at the target and its answer is held until `answer` is called; nothing else is held. */
function heldPress(): { fault: FakeLibraryFault; reached: Promise<void>; answer: () => void } {
  let reach: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => { reach = resolve; });
  let answer: () => void = () => undefined;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  let held = false;
  const fault: FakeLibraryFault = (call, library) => {
    if (held || call.value.node !== RENEW_CARD) return undefined;
    held = true;
    library.renewals.card = (library.renewals.card ?? 0) + 1;
    reach();
    return answered.then(() => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, actedOn: "card", pageChanged: true }, effectApplied: true, draft: { actionId: RENEW_CARD, input: call.value, effect: "mutate", proposes: true } }));
  };
  return { fault, reached, answer: () => answer() };
}

/** Lets every timer and pending turn that is ready run, a few times over. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("closing Core while an attempt presses a lasting act", () => {
  it("stops the attempt, records the press as one that may have landed, and the next Core does not press it again", async () => {
    const press = heldPress();
    const before = await laterAttempts(cleanups, { fault: press.fault });
    let answered: Awaited<ReturnType<typeof before.attempt>> | undefined;
    let thrown: unknown;
    const running = before.attempt({ instruction: CARD_TASK, taskProcessing: { process: {} }, permittedConsequences: ["modify_existing"], script: [readLoans(), pressCard("card"), complete("Done.")] })
      .then((done) => { answered = done; }, (error: unknown) => { thrown = error; });
    await press.reached;

    // The client never answers, and close still finishes.
    await before.service.close();
    // Once close has returned, the attempt has stopped: nothing of it is left running against the closed service.
    // Its caller is answered with the attempt waiting to be carried on, never with an ending or a failure.
    expect(thrown).toBeUndefined();
    expect(answered?.answer.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "interrupted" });
    expect(answered?.answer.attempt?.endedAtMs).toBeUndefined();
    expect(answered?.answer.result?.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);
    await running;

    const after = await laterAttempts(cleanups, { restart: before.restart() });
    // The press is on the record as one that may have landed: its outcome is not known, and the record says so.
    const recorded = await after.actsOn();
    expect(recorded?.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);
    // The task's own memory holds the same, so the next attempt at the task starts from it.
    const left = (await after.rows()).at(-1)!;
    expect((await after.memory.get(after.projectId, left.attempt.taskId))?.acts?.data.acts).toEqual([expect.objectContaining({ state: "may_have_landed" })]);
    // The row the closed Core left is unended, so every reader sees it cut off and waiting to be carried on.
    expect(left.attempt.status).toBe("working");
    expect(automationStudioAnswerFirstInterruptedView(left)?.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "interrupted" });

    // The client answers late. Nothing of the closed service acts on it: no call, and no write to the record.
    const callsAtClose = before.target.library.calls.length;
    const recordAtClose = JSON.stringify(recorded);
    press.answer();
    await settle();
    expect(before.target.library.calls.length).toBe(callsAtClose);
    expect(JSON.stringify(await after.actsOn())).toBe(recordAtClose);

    // The next Core's attempt at the same task asks for the press again: it is refused until the page is looked at, and the card is renewed once.
    const next = await after.attempt({ instruction: CARD_TASK, taskProcessing: { process: {} }, permittedConsequences: ["modify_existing"], script: [pressCard("again"), complete("Done.")] });
    expect(after.target.library.renewals.card).toBe(1);
    expect(next.answer.status).toBe("answered");
  });

  it("finishes with no attempt running, and after one that ended", async () => {
    await expect(new AutomationStudioService().close()).resolves.toBeUndefined();
    const lane = await laterAttempts(cleanups);
    const done = await lane.attempt({ instruction: CARD_TASK, taskProcessing: { process: {} }, permittedConsequences: ["modify_existing"], script: [readLoans(), pressCard("card"), complete("Done.")] });
    expect(done.answer.attempt?.status).toBe("achieved");
    await expect(lane.service.close()).resolves.toBeUndefined();
    expect(lane.target.library.renewals.card).toBe(1);
  });
});
