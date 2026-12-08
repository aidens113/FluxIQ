// @fluxiq-test-group real-sql
// The keep-going table's rows about a person: a permission allowed or declined, a check only a
// person can clear, the attempt steered when it is stuck, asking without waiting, and a Stop. Nothing here has a clock.
// A person's Stop always wins, and it comes back as a normal return with what the attempt had.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND, AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION, AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION } from "../../../../../../../runtime/automation-parking/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult, AutomationStudioLlmTaskRequest } from "../../../../../../../runtime/llm/index.ts";
import { AutomationStudioLlmProviderError } from "../../../../../../../runtime/models/failures/index.ts";
import type { AutomationStudioService } from "../../../../../service.ts";
import { automationStudioAnswerFirstAttemptPorts } from "../../../index.ts";
import { complete, LOOK_TOOL, READ_LOANS, RENEW_CARD, runNode, scriptedAttempt, toolCall } from "../../fake-library.ts";
import { decisions, expectEnded, expectPresses, expectReached, held, heldAtSteer, keptAttempt, noWaiting, pendingAsk } from "../support.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const check = (call: { value: JsonObject }): AutomationStudioLlmEvidenceToolExecutionResult => ({
  kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "needs_person" }, effectApplied: false, personNeeded: true,
  draft: { actionId: String(call.value.node), input: call.value, effect: "observe", proposes: true, ranWith: { node: String(call.value.node), parameters: {} } }
});

// The one question is put when the attempt starts, about what the chat's reading declared, and never at
// the press (t976; the user's rule: a dangerous act asks only when a Flow or chat starts).
describe("a permission", () => {
  it("allowed continues in place, with no clock on the question", async () => {
    const hold = held();
    const seen: string[] = [];
    const generating = scriptedAttempt({
      taskProcessing: null,
      instruction: "Renew the card on my library account.",
      taskActs: ["send_or_publish"],
      before: hold.before,
      script: [
        runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }),
        (request) => {
          seen.push(JSON.stringify(request.context.evidenceLoop?.evidence));
          return complete("Renewed the card.");
        }
      ]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    const ask = await pendingAsk(service, projectId, flowId);
    expect(ask.timeoutMs).toBeNull();
    expect(ask.onTimeout).toBeNull();
    // The row is written just after the question shows, so it is waited for rather than read once.
    await vi.waitFor(async () => expect((await keptAttempt(service, projectId, flowId))?.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "permission" }), { timeout: 10_000, interval: 25 });
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "grant" });
    const attempt = await generating;
    const answer = expectReached(attempt);
    expect(answer.result).toMatchObject({ kind: "done_on_site" });
    expectPresses(attempt, { card: 1 });
    expect(seen[0]).toContain("actedOn");
  });

  it("declined looks for another way, and reaches the result without that act", async () => {
    const hold = held();
    const declined: string[] = [];
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      instruction: "List every loan on my library account, renewing the card if you can.",
      taskActs: ["send_or_publish"],
      before: hold.before,
      script: [
        runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }),
        (request) => {
          declined.push(JSON.stringify(request.context.evidenceLoop?.evidence));
          return runNode("read", READ_LOANS, {}, [], { add: true });
        },
        complete("I did not renew the card, and here are the loans.")
      ]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    const ask = await pendingAsk(service, projectId, flowId);
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "deny" });
    const attempt = await generating;
    expect(declined[0]).toContain("\"declined\":true");
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    expect(answer.result?.acts).toEqual([]);
    expectPresses(attempt, {});
  });
});

/** A look that met a check, as the web domain answers it (t885): the person's, standing as a look that proposes nothing. */
const lookCheck = (call: { toolId: string; value: JsonObject }): AutomationStudioLlmEvidenceToolExecutionResult => ({
  kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "needs_person" }, effectApplied: false, personNeeded: true, resultCode: "web.action.rejected.needs_person",
  draft: { actionId: call.toolId, input: call.value, effect: "observe", proposes: false }
});

/** The top group of a decision's `core.current_view`: the look the decision reads the page from. */
const topView = (request: AutomationStudioLlmTaskRequest) => {
  const view = request.context.evidenceLoop?.evidence.find((entry) => entry.toolId === "core.current_view")?.value as { groups?: { group: string; callId: string }[] } | undefined;
  return view?.groups?.find((group) => group.group === "top");
};

describe("a check only a person can clear", () => {
  it("waits for the person with no clock, and continues when they clear it", async () => {
    const hold = held();
    let checks = 1;
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      fault: (call) => call.value.node === READ_LOANS && checks-- > 0 ? check(call) : undefined,
      script: [runNode("read.checked", READ_LOANS, {}, [], { add: true }), runNode("read", READ_LOANS, { again: true }, [], { add: true }), complete("Listed.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    const ask = await pendingAsk(service, projectId, flowId, AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND);
    expect(ask.timeoutMs).toBeNull();
    // The row is written just after the question shows, so it is waited for rather than read once.
    await vi.waitFor(async () => expect((await keptAttempt(service, projectId, flowId))?.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "person_only_check" }), { timeout: 10_000, interval: 25 });
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION });
    const attempt = await generating;
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    // The next decision sees the page as it is after the check, as its current view: the fresh look the cleared call
    // stands with, never the page from before it (scripted pair run-mwa3kh87-d34c2f04 read a gone page's handles).
    // Here the page after the check reads exactly as the opening look did, so the view keeps that look's call and the
    // request's cached part stays the same bytes (t1170; the user, 2026-12-04: "make sure that llm prompt caching is
    // actuallly working properly"). A page that reads differently gets the cleared call's own id.
    const [first, next] = decisions(attempt) as [AutomationStudioLlmTaskRequest, AutomationStudioLlmTaskRequest];
    expect(topView(next)).toEqual(topView(first));
    expect(topView(next)).toMatchObject({ callId: "initial.library.look", value: { page: { heading: "Your account" } } });
  });

  it("pauses at every fresh check the person clears, however many, and the same round goes on from each (run-mwa19obz-abd5d558)", async () => {
    // The site put a new check in front of every few loads. The fourth in one round was never put to the person:
    // the round threw, the check stayed on the page, and the next round started over from there.
    const hold = held();
    const checked = new Set<number>();
    const reads = [1, 2, 3, 4, 5];
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      fault: (call) => {
        const page = (call.value.parameters as JsonObject | undefined)?.page;
        if (call.value.node !== READ_LOANS || typeof page !== "number" || checked.has(page)) return undefined;
        checked.add(page);
        return check(call);
      },
      // Each checked call stands as the domain described it once cleared, with nothing read; the last read reads the list.
      script: [...reads.map((page) => runNode(`read.${page}`, READ_LOANS, { page }, [], page === 1 ? { add: true } : {})), runNode("read.all", READ_LOANS, { all: true }, [], { add: true }), complete("Listed.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    let finished = false;
    const settled = generating.finally(() => { finished = true; });
    const answered: string[] = [];
    while (!finished) {
      const [conversation] = await service.conversations.listConversations({ projectId, subject: { kind: "flow", id: flowId } });
      const thread = conversation ? await service.conversations.getConversation({ projectId, conversationId: conversation.conversationId }) : null;
      const ask = thread?.turns.map((turn) => turn.ask).find((each) => each?.status === "pending" && each.control?.kind === AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND && !answered.includes(each.askId));
      if (ask) {
        answered.push(ask.askId);
        await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION });
      } else {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    const attempt = await settled;
    // Every check was put to the person, the fourth and fifth included.
    expect(answered).toHaveLength(reads.length);
    expect(expectReached(attempt).result?.rows?.totalRows).toBe(3);
    // One decision per step and one to complete: no step was asked for twice, and nothing started over.
    expect(decisions(attempt)).toHaveLength(reads.length + 2);
  });

  // t885 (`run-mwaknxf9-7549d126`): a look took a robot check as a page, and the model stopped on it. The web domain
  // now answers such a look `personNeeded`, and a look pauses the attempt in place as any call does.
  it("a look that meets a check pauses in place: the round's opening look, and the same round goes on from the cleared look", async () => {
    const hold = held();
    let checks = 1;
    let asked: AutomationStudioLlmTaskRequest[] = [];
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      wrapProvider: (provider, requests) => {
        asked = requests;
        return provider;
      },
      fault: (call) => call.toolId === LOOK_TOOL && checks-- > 0 ? lookCheck(call) : undefined,
      script: [runNode("read", READ_LOANS, {}, [], { add: true }), complete("Listed.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    const ask = await pendingAsk(service, projectId, flowId, AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND);
    expect(ask.timeoutMs).toBeNull();
    await vi.waitFor(async () => expect((await keptAttempt(service, projectId, flowId))?.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "person_only_check" }), { timeout: 10_000, interval: 25 });
    // Nothing is decided while the person clears it.
    expect(decisions({ requests: asked })).toHaveLength(0);
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION });
    const attempt = await generating;
    expect(expectReached(attempt).result?.rows?.totalRows).toBe(3);
    // One decision per step and one to complete: the round never started over, and nothing ran twice.
    const steps = decisions(attempt);
    expect(steps).toHaveLength(2);
    expect(attempt.library.calls.filter((call) => call.value.node === READ_LOANS)).toHaveLength(1);
    // The opening look met the check, and the look after Continue is the one the round goes on from.
    expect(attempt.library.calls.slice(0, 3).map((call) => call.toolId === LOOK_TOOL ? "look" : String(call.value.node))).toEqual(["look", "look", READ_LOANS]);
    // The round's first decision reads the page from the opening look as the person left it, never the check.
    expect(topView(steps[0]!)).toMatchObject({ callId: "initial.library.look", value: { page: { heading: "Your account" } } });
  });

  it("a look that meets a check pauses in place: the model's own look, and the next decision of the same round reads the cleared look", async () => {
    const hold = held();
    let checks = 1;
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      fault: (call) => call.toolId === LOOK_TOOL && call.value.again === true && checks-- > 0 ? lookCheck(call) : undefined,
      script: [toolCall("look.checked", LOOK_TOOL, { again: true }), runNode("read", READ_LOANS, {}, [], { add: true }), complete("Listed.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    const ask = await pendingAsk(service, projectId, flowId, AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND);
    expect(ask.timeoutMs).toBeNull();
    await vi.waitFor(async () => expect((await keptAttempt(service, projectId, flowId))?.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "person_only_check" }), { timeout: 10_000, interval: 25 });
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_DONE_OPTION });
    const attempt = await generating;
    expect(expectReached(attempt).result?.rows?.totalRows).toBe(3);
    // One decision per step and one to complete: the look was not asked for again, and the round did not start over.
    const steps = decisions(attempt);
    expect(steps).toHaveLength(3);
    expect(attempt.library.calls.filter((call) => call.value.again === true)).toHaveLength(1);
    expect(attempt.library.calls.filter((call) => call.value.node === READ_LOANS)).toHaveLength(1);
    // The decision after the check reads the page from the look the person cleared. It reads exactly as the opening look
    // did, so it keeps that look's call and the request's cached part stays the same bytes (t1170; the user, 2026-12-04:
    // "make sure that llm prompt caching is actuallly working properly").
    expect(topView(steps[1]!)).toEqual(topView(steps[0]!));
    expect(topView(steps[1]!)).toMatchObject({ callId: "initial.library.look", value: { page: { heading: "Your account" } } });
  });

  it("its Stop ends the task as a person's Stop, with what it had", async () => {
    const hold = held();
    let checks = 1;
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      fault: (call) => (call.value.parameters as JsonObject | undefined)?.second === true && checks-- > 0 ? check(call) : undefined,
      script: [runNode("read", READ_LOANS, {}, [], { add: true }), runNode("read.checked", READ_LOANS, { second: true }, [], {}), complete("Listed.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    const ask = await pendingAsk(service, projectId, flowId, AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND);
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "choice", value: AUTOMATION_STUDIO_PERSON_NEEDED_STOP_OPTION });
    const attempt = await generating;
    const answer = expectEnded(attempt, "stopped_by_person");
    expect(answer.result).toMatchObject({ kind: "rows", label: "unverified" });
    expect(answer.result?.rows?.totalRows).toBe(3);
  });
});

describe("a check with nobody to ask", () => {
  it("stays waiting for a person, honestly, with what it has, and spends no more", async () => {
    let checks = 1;
    const attempt = await scriptedAttempt({
      taskProcessing: { process: {} },
      before: (service) => { Object.defineProperty(service.conversations, "available", { value: false }); },
      fault: (call) => (call.value.parameters as JsonObject | undefined)?.second === true && checks-- > 0 ? check(call) : undefined,
      script: [runNode("read", READ_LOANS, {}, [], { add: true }), runNode("read.checked", READ_LOANS, { second: true }, [], {}), complete("Never asked.")]
    }, cleanups);
    expect(attempt.hung).toBe(false);
    expect(attempt.scriptRanOut).toBe(false);
    const answer = attempt.answered.status === "answered" ? attempt.answered : undefined;
    expect(answer?.attempt).toMatchObject({ status: "waiting_for_person", waitingFor: "person_only_check" });
    expect(answer?.attempt.endedAtMs).toBeUndefined();
    expect(answer?.result?.rows?.totalRows).toBe(3);
    expect(decisions(attempt)).toHaveLength(2);
  });
});

describe("an attempt stuck in a loop", () => {
  /** Whether Core asked the model to decide how to go on: a steer or a refused repeat carrying the decision (t962). */
  const asksDecision = (request: AutomationStudioLlmTaskRequest): boolean => (request.context.evidenceLoop?.evidence ?? []).some((entry) => typeof entry.value === "object" && entry.value !== null && !Array.isArray(entry.value) && "decide" in entry.value);
  /** Reads the wrong list again and again, until `unstuck` says the request shows what gets it out; answers the first ask to decide with `decision`, where given. */
  const stuckScript = (unstuck: (request: AutomationStudioLlmTaskRequest) => boolean, decision?: JsonObject) => {
    let decided = false;
    let changed = false;
    const decide = (request: AutomationStudioLlmTaskRequest) => {
      if (decision && !decided && asksDecision(request)) {
        // Asking the person is a last resort (t969; the user, 2026-11-19: "it seems to be asking the user too quickly for
        // input", and "ONLY stop and ask user for feedback if its legit impossible"): offered only once the model changed
        // approach and the repeat came back (`runtime/llm/loop-decision/options.ts`). Where it is not offered the model
        // changes approach first, then keeps repeating so the loop persists. t983 (002650596) dropped this gate with the
        // model ladder and t994 re-pinned this test to that; t1000 restored the gate without the ladder part.
        if (!/"offered":\[[^\]]*"ask_person"/u.test(JSON.stringify(request.context.evidenceLoop?.evidence))) {
          if (changed) return runNode("read.stuck", READ_LOANS, { from: "the wrong list" }, [], {});
          changed = true;
          return toolCall("decide.0", "core.loop_decision", { decision: "change_approach", approach: "Look for the list that holds the loans." });
        }
        decided = true;
        return toolCall("decide.1", "core.loop_decision", decision);
      }
      if (!unstuck(request)) return runNode("read.stuck", READ_LOANS, { from: "the wrong list" }, [], {});
      const done = request.context.evidenceLoop?.evidence.some((entry) => JSON.stringify(entry.value).includes("Atlas of Rivers"));
      return done ? complete("Listed.") : runNode("read", READ_LOANS, {}, [], { add: true });
    };
    return Array.from({ length: 300 }, () => decide);
  };
  const failing = (call: { value: JsonObject }): AutomationStudioLlmEvidenceToolExecutionResult | undefined => (call.value.parameters as JsonObject | undefined)?.from === "the wrong list" ? { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "target_not_found" }, effectApplied: false, resultCode: "web.action.rejected.target_not_found", failure: { category: "target_not_found", code: "web.target.not_found", retryable: false, stage: "dispatch" } } : undefined;
  const ANSWER = "Try it once more from the list.";
  const QUESTION = "Which list holds the loans: the wrong one keeps failing?";
  const ASK: JsonObject = { decision: "ask_person", question: QUESTION, why: "The list that holds the loans cannot be found from the page, and only the person can say which list they mean." };
  const told = (request: AutomationStudioLlmTaskRequest): string => JSON.stringify(request.context);

  // t962: told it is repeating itself, the model decides; its ask_person posts its own question, and the attempt never waits (R7).
  it("asks the person the model's own question when the model decides so, steers a fresh round on without waiting, and a later answer reaches a later round's note", async () => {
    const hold = held();
    const steer = heldAtSteer();
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: (service, project) => {
        noWaiting()(service);
        hold.before(service, project);
      },
      wrapProvider: steer.wrap,
      fault: failing,
      // Out of the loop only once the person's words reach it.
      script: stuckScript((request) => told(request).includes(ANSWER), ASK)
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    // The model is asked again, on a round steered onto a different way, while the question is still open.
    const steered = await steer.steered;
    expect(told(steered)).toContain("Take a different way to the result");
    expect(told(steered)).toContain("Do not wait for them");
    const ask = await pendingAsk(service, projectId, flowId, "stuck_in_a_loop");
    expect(ask.kind).toBe("open");
    expect(ask.timeoutMs).toBeNull();
    const kept = await keptAttempt(service, projectId, flowId);
    expect(kept?.attempt.status).toBe("working");
    expect(kept?.attempt).not.toHaveProperty("waitingFor");
    // The model changed approach before the person was offered (t1000 brief, restoring t969 after t983 and t994).
    expect(kept?.tried.decisions?.map((each) => each.decision)).toEqual(["change_approach", "ask_person"]);
    await service.conversations.answerAsk({ projectId, askId: ask.askId, kind: "text", value: ANSWER });
    steer.release();
    const attempt = await generating;
    const answer = expectReached(attempt);
    expect(answer.result?.rows?.totalRows).toBe(3);
    // The person's words reached a later round's note, as theirs.
    const guided = decisions(attempt).find((request) => told(request).includes(ANSWER));
    expect(guided && told(guided)).toContain("personSaid");
    expect(attempt.said.some((line) => line.includes("Decided how to go on"))).toBe(true);
    expect(attempt.said.some((line) => line.includes("Got your answer"))).toBe(true);
    expect(Object.values(answer.attempt.loopsCaught).reduce((sum, each) => sum + each.askPerson, 0)).toBe(1);
  });

  it("with a model that never decides, nobody is asked: each stopped round is steered off what it repeated, and it goes on until its budget is gone", async () => {
    const attempt = await scriptedAttempt({
      taskProcessing: { process: {} },
      before: (service) => {
        noWaiting()(service);
        Object.defineProperty(service.conversations, "available", { value: false });
      },
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.02 },
      budgetUsd: 0.8,
      wrapProvider: (provider) => ({ ...provider, estimateCostUsd: () => 0.02 }),
      keepLooking: true,
      fault: failing,
      script: stuckScript(() => false)
    }, cleanups);
    expect(attempt.hung).toBe(false);
    const answer = expectEnded(attempt, "budget_out");
    expect(answer.attempt).not.toHaveProperty("waitingFor");
    expect(Object.values(answer.attempt.loopsCaught).reduce((sum, each) => sum + each.askPerson, 0)).toBe(0);
    expect(Object.values(answer.attempt.loopsCaught).reduce((sum, each) => sum + each.changeApproach, 0)).toBeGreaterThanOrEqual(1);
    // It was asked to decide, plainly, before any round was stopped.
    expect(decisions(attempt).some((request) => asksDecision(request))).toBe(true);
    const steered = decisions(attempt).find((request) => told(request).includes("loopStopped"));
    expect(steered && told(steered)).toContain("Take a different approach");
    expect(steered && told(steered)).not.toContain("personAsked");
  });

  it("the person's Stop while the model's question is open ends it, with what it had, and closes the question", async () => {
    const hold = held();
    const steer = heldAtSteer();
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: (service, project) => {
        noWaiting()(service);
        hold.before(service, project);
      },
      wrapProvider: steer.wrap,
      fault: failing,
      script: stuckScript(() => false, ASK)
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    await steer.steered;
    const ask = await pendingAsk(service, projectId, flowId, "stuck_in_a_loop");
    service.buildCancellation.cancel(projectId, flowId);
    steer.release();
    const attempt = await generating;
    expectEnded(attempt, "stopped_by_person");
    const [conversation] = await service.conversations.listConversations({ projectId, subject: { kind: "flow", id: flowId } });
    const thread = conversation ? await service.conversations.getConversation({ projectId, conversationId: conversation.conversationId }) : null;
    expect(thread?.turns.map((turn) => turn.ask).find((each) => each?.askId === ask.askId)?.status).not.toBe("pending");
  });
});

describe("a person's Stop", () => {
  it("mid-round is a normal return with what it had, and asks nothing more", async () => {
    const hold = held();
    const attempt = await scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      script: [
        runNode("read", READ_LOANS, {}, [], { add: true }),
        () => {
          void hold.ready().then(({ service, projectId, flowId }) => service.buildCancellation.cancel(projectId, flowId));
          return toolCall("look.after", LOOK_TOOL, { again: true });
        },
        complete("Never asked.")
      ]
    }, cleanups);
    const answer = expectEnded(attempt, "stopped_by_person");
    expect(answer.result).toMatchObject({ kind: "rows", label: "unverified" });
    expect(answer.result?.missingWhat).toMatch(/stopped/iu);
    expect(answer.attempt.spend.usd).toBeGreaterThan(0);
    expect(decisions(attempt).length).toBeLessThanOrEqual(3);
  });

  it("during a permission wait wins over the question", async () => {
    const hold = held();
    const generating = scriptedAttempt({
      taskProcessing: null,
      instruction: "Renew the card on my library account.",
      taskActs: ["send_or_publish"],
      before: hold.before,
      script: [runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }), complete("Never asked.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    await pendingAsk(service, projectId, flowId);
    service.buildCancellation.cancel(projectId, flowId);
    const attempt = await generating;
    expectEnded(attempt, "stopped_by_person");
    expectPresses(attempt, {});
  });

  it("during a check's wait wins over the check", async () => {
    const hold = held();
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: hold.before,
      fault: (call) => call.value.node === READ_LOANS ? check(call) : undefined,
      script: [runNode("read.checked", READ_LOANS, {}, [], { add: true }), complete("Never asked.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    await pendingAsk(service, projectId, flowId, AUTOMATION_STUDIO_PERSON_NEEDED_CONTROL_KIND);
    service.buildCancellation.cancel(projectId, flowId);
    expectEnded(await generating, "stopped_by_person");
  });

  it("during a wait for a silent provider wakes it, and nothing more is asked", async () => {
    const hold = held();
    let waiting = false;
    const generating = scriptedAttempt({
      taskProcessing: { process: {} },
      before: (service: AutomationStudioService, project) => {
        hold.before(service, project);
        automationStudioAnswerFirstAttemptPorts(service).sleep = async (_ms, signal) => {
          waiting = true;
          await new Promise<void>((resolve) => {
            if (signal?.aborted) resolve();
            signal?.addEventListener("abort", () => resolve(), { once: true });
          });
        };
      },
      wrapProvider: (provider) => ({
        ...provider,
        runTask: async (request, execution) => {
          if (request.taskKind === "evidence_tool_decision") throw new AutomationStudioLlmProviderError("llm.provider_timeout", "No answer.", false);
          return await provider.runTask(request, execution);
        }
      }),
      script: [complete("Never asked.")]
    }, cleanups);
    const { service, projectId, flowId } = await hold.ready();
    while (!waiting) await new Promise((resolve) => setTimeout(resolve, 25));
    service.buildCancellation.cancel(projectId, flowId);
    const attempt = await generating;
    const answer = expectEnded(attempt, "stopped_by_person");
    // The wait costs nothing; the one request that ran out of time may have been billed, so it is charged its hold (t1131 finding 5).
    expect(answer.attempt.spend.usd).toBeGreaterThan(0);
    expect(answer.attempt.spend.usd).toBeLessThan(0.05);
  });
});
