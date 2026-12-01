// @fluxiq-test-group real-sql
// Run of a task's Flow, and the two presses on a task's answer, as FluxNode runs, every hop real (t885, t869,
// t1114 I-5, B8b): the chat's `run.execute` on the Flow a task saved, the FluxNode service a server builds, and the
// answer-first attempt on the lending library with a scripted model (`runtime/conversations/fluxnodes/tests/chat-world.ts`).
//
// Pinned:
// - **Run of the Flow.** It runs the Flow's FluxNode by name and replays it: the first replay is the Flow's one judged
//   whole run, and the next makes no model call (`answer-first/completion/replay-stands.ts`). A Flow saved before
//   it was any FluxNode's is registered on the fly from its goal and its task's start, and the run takes that same
//   Flow. Run again is that same start by name.
// - **No press endpoint.** `run-task-again` and `carry-on-task-attempt` are gone: a client starts or resumes the run.
// - **Carry on.** A run the person stopped is resumed by its handle with budget added, inside the carry-on decision's
//   hold (`answer-first/carry-on/`), and the same attempt goes on. A resume made outside that hold starts a new attempt.
//   The attempt's own budget is what it had plus what the person added, and its purse for the rest is what was left
//   plus what was added, never a fresh run's whole budget.

import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation.ts";
import { automationStudioAnswerFirstCarryOn, automationStudioAnswerFirstTaskKey } from "../../../../framework/automation-service/service/answer-first/index.ts";
import { complete } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { automationStudioConversationCommandWork, automationStudioConversationFluxNodeCaller } from "../../../../runtime/conversations/index.ts";
import { CHAT_WORLD_START, chatWorld } from "../../../../runtime/conversations/fluxnodes/tests/chat-world.ts";
import { registerAutomationStudioApi } from "../handlers/index.ts";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const PERSON: ProgramApiActor = { sessionId: "panel.session.ana", userId: "user.ana", roleId: "owner", permissions: ["programs.read", "programs.write", "runtime.control", "flows.write"], channel: "panel" };
const ANA = automationStudioConversationFluxNodeCaller(PERSON, false);
const WORDS = "List my loans whose title has Atlas in it.";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await automationStudioConversationCommandWork.idle();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function world() {
  return await chatWorld(cleanups, {
    actor: PERSON,
    registryOf: (service) => {
      const registry = new GlobalProgramApiRegistry();
      registerAutomationStudioApi(registry, service);
      return registry;
    }
  });
}

/** The task's first run, from the chat: it explores the library and saves its Flow. */
async function taskDone(lane: Awaited<ReturnType<typeof world>>) {
  lane.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
  const execution = await lane.say("flow.createHere", {}, WORDS);
  if (!execution.run) throw new Error(`no run started: ${(await lane.lastTurn())?.text}`);
  return { run: execution.run, result: await lane.ended(ANA, execution.run.runId) };
}

describe("Run of a task's Flow, as a FluxNode run", () => {
  it("runs the Flow's FluxNode by name and replays it, then with no model call at all", async () => {
    const lane = await world();
    const done = await taskDone(lane);
    const proving = lane.arm();
    const ran = await lane.say("run.execute", { flowId: done.result.flowId }, "Run it");
    expect(ran.run?.name).toBe(done.run.name);
    expect(await lane.ended(ANA, ran.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", flowId: done.result.flowId });
    expect(proving.decisions()).toEqual([]);
    const model = lane.arm();
    const again = await lane.say("run.execute", { flowId: done.result.flowId }, "Run it again");
    expect(await lane.ended(ANA, again.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    expect(model.asked()).toEqual([]);
  });

  it("registers a Flow saved before it was any FluxNode's from its goal and its task's start, and takes that Flow", async () => {
    const lane = await world();
    const done = await taskDone(lane);
    // The Flow as the chat's old door left it: no FluxNode named in it, its task's memory under the words key.
    const flow = await lane.service.getFlow(lane.project.id, done.result.flowId);
    await lane.service.saveFlow({ projectId: lane.project.id, flow: { ...flow, metadata: { ...(flow.metadata ?? {}), fluxNode: null } } });
    await lane.restartFluxNodes();
    const model = lane.arm();
    const ran = await lane.say("run.execute", { flowId: done.result.flowId }, "Run it");
    expect(ran.run?.name).toBe(done.run.name);
    expect(await lane.ended(ANA, ran.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", flowId: done.result.flowId });
    expect(model.decisions()).toEqual([]);
    expect((await lane.service.getFlow(lane.project.id, done.result.flowId)).metadata?.fluxNode).toMatchObject({ name: done.run.name });
  });
});

describe("the presses on a task's answer, as FluxNode runs", () => {
  it("are no program endpoints: Run again starts the FluxNode by name and Carry on resumes its run (t1114 B8b)", async () => {
    const lane = await world();
    const taskId = automationStudioAnswerFirstTaskKey({ instructionText: WORDS, startLocation: CHAT_WORLD_START });
    expect(await lane.call("run-task-again", { projectId: lane.project.id, taskId })).toMatchObject({ ok: false });
    expect(await lane.call("carry-on-task-attempt", { projectId: lane.project.id, attemptId: "attempt.none", addUsd: 1 })).toMatchObject({ ok: false });
  });

  it("Carry on resumes a run the person stopped by its handle, and the same attempt goes on with what was left and what was added", async () => {
    const lane = await world();
    // The model's second decision waits until the person has stopped the run, as a slow call does.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slowCall = async () => {
      await held;
      return complete("Found the loans.");
    };
    const model = lane.arm({ script: [findLoans("Atlas"), slowCall] });
    const asked = await lane.ask("flow.createHere", {}, WORDS);
    const runId = asked.run!.runId;
    while (model.decisions().length < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    const stopping = lane.fluxNodes.stop(ANA, runId, {});
    release();
    await stopping;
    const stopped = await lane.ended(ANA, runId);
    await automationStudioConversationCommandWork.idle();
    expect(stopped).toMatchObject({ status: "stopped" });
    expect(stopped.resumeHandle).toEqual(expect.any(String));
    const attemptId = stopped.attemptId!;
    const before = await lane.call(AUTOMATION_STUDIO_ENDPOINTS.getTaskAttempt, { projectId: lane.project.id, attemptId });
    expect(before.payload.outcome.attempt).toMatchObject({ status: "stopped_by_person" });
    const { budget, spend } = before.payload.outcome.attempt as { budget: { usd: number }; spend: { usd: number } };

    // The press: its decision (`answer-first/carry-on/`) claims the attempt and holds what the rest may spend, and the
    // FluxNode run resumed by its handle goes on inside that hold, so the same attempt goes on.
    lane.arm({ script: [complete("Found the loans.")] });
    const pressed = await automationStudioAnswerFirstCarryOn(lane.service, { paths: lane.service.projectPaths, flows: lane.service.flowPaths, projects: lane.service.projects }, { projectId: lane.project.id, attemptId, addUsd: 1 }, async () => {
      const carried = await lane.fluxNodes.start(ANA, { resumeHandle: stopped.resumeHandle!, addBudgetUsd: 1 });
      if (!carried.ok) throw new Error(`the resume was refused: ${JSON.stringify(carried.refusal)}`);
      return await lane.ended(ANA, carried.value.runId);
    });
    if (!pressed.ok) throw new Error(pressed.say);
    expect(pressed).toMatchObject({ attemptId, budgetUsd: budget.usd + 1 });
    expect(await pressed.finished).toMatchObject({ status: "achieved", attemptId });
    const after = await lane.call(AUTOMATION_STUDIO_ENDPOINTS.getTaskAttempt, { projectId: lane.project.id, attemptId });
    expect(after.payload.outcome.attempt).toMatchObject({ attemptId, status: "achieved", budget: { usd: budget.usd + 1 } });
    // What the rest could spend was the press's hold: what was left and what was added, never a fresh run's whole budget.
    expect(after.payload.outcome.attempt.spend.usd - spend.usd).toBeLessThanOrEqual(budget.usd - spend.usd + 1);
  });
});
