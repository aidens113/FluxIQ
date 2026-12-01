// @fluxiq-test-group real-sql
// The chat's road onto FluxNodes, every hop real (t1114 I-5): a command run the way a person's turn runs it, its
// context made from the request (`conversation-requests/command-context.ts`), the program registry and its
// endpoints, the FluxNode service a server builds, and the answer-first attempt on the lending library with a
// scripted model. Pinned: a chat task is a run of the person's own, in their project, keyed by their words and
// naming the runtime its environment names; the thread reads its attempt back; and the same words again replay
// what it saved: the first replay is the Flow's one judged whole run (`answer-first/completion/replay-stands.ts`,
// `flow_not_proven`), and every replay after it stands on that record with no model call at all.
//
// The caller is what a paired extension's token becomes (`apps/web/src/lib/program-route.ts`, `pairedClientActor`).

import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation.ts";
import { complete } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { automationStudioConversationCommandWork, automationStudioConversationFluxNodeCaller, automationStudioConversationFluxNodeName } from "../../../../runtime/conversations/index.ts";
import { CHAT_WORLD_RUNTIME, CHAT_WORLD_START, chatWorld } from "../../../../runtime/conversations/fluxnodes/tests/chat-world.ts";
import { registerAutomationStudioApi } from "../handlers/index.ts";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const PAIRED: ProgramApiActor = { sessionId: "client-gateway:gw-1", userId: "user.ana", roleId: "operator", permissions: ["programs.read", "programs.write", "runtime.control", "flows.write"], channel: "paired-client" };
const ANA = automationStudioConversationFluxNodeCaller(PAIRED, true);
const WORDS = "List my loans whose title has Atlas in it.";
const PAGE = CHAT_WORLD_START;
const ACHIEVED = "I got what you asked for, and it was checked once against what you asked.";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await automationStudioConversationCommandWork.idle();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function road() {
  return await chatWorld(cleanups, {
    actor: PAIRED,
    registryOf: (service) => {
      const registry = new GlobalProgramApiRegistry();
      registerAutomationStudioApi(registry, service);
      return registry;
    }
  });
}

/** The task's first run: it explores the library, finds the loans, and the judge says yes. */
async function firstRun(world: Awaited<ReturnType<typeof road>>) {
  const model = world.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
  const execution = await world.say("flow.createHere", { instruction: "Find the Atlas loans." }, WORDS);
  if (!execution.run) throw new Error(`no run started: ${JSON.stringify(execution)} / ${(await world.lastTurn())?.text}`);
  return { execution, run: execution.run, result: await world.ended(ANA, execution.run.runId), model };
}

describe("a task typed in the chat, as a FluxNode run", () => {
  it("is a run of the person's own, in their project, keyed by their words, naming the runtime its environment names", async () => {
    const world = await road();
    const { execution, run, result, model } = await firstRun(world);
    expect(execution).toMatchObject({ capabilityId: "flow.createHere", status: "started" });
    expect(run.name).toBe(automationStudioConversationFluxNodeName.ofWords(WORDS, PAGE));
    expect(result).toMatchObject({ status: "achieved", path: "explored", projectId: world.project.id, name: run.name });
    expect(model.decisions().length).toBeGreaterThan(0);
    // Its Flow lives in the person's project, as that FluxNode, on the environment's runtime, with their words as its one goal.
    const flow = await world.service.getFlow(world.project.id, result.flowId);
    expect(flow.metadata?.fluxNode).toMatchObject({ name: run.name, spec: { runtime: CHAT_WORLD_RUNTIME, goal: WORDS, start: PAGE } });
    const goals = (await world.service.getFlowInstructionSet({ projectId: world.project.id, flowId: result.flowId })).filter((instruction) => instruction.tags?.includes("generation"));
    expect(goals.map((goal) => goal.body)).toEqual([WORDS]);
    expect(await world.lastTurn()).toMatchObject({ text: ACHIEVED, attachment: { kind: "panel-capability-result", ref: "flow.createHere" } });
  });

  it("lets the thread read its attempt back by route", async () => {
    const world = await road();
    const { result } = await firstRun(world);
    const listed = await world.call(AUTOMATION_STUDIO_ENDPOINTS.listConversationTaskAttempts, { projectId: world.project.id, conversationId: world.conversationId });
    expect(listed.ok).toBe(true);
    expect(listed.payload.outcomes).toHaveLength(1);
    expect(listed.payload.outcomes[0]).toMatchObject({ attempt: { status: "achieved", attemptId: result.attemptId, flowId: result.flowId } });
  });

  it("replays what it saved when the same words come again, by the FluxNode's name, and then with no model call at all", async () => {
    const world = await road();
    const first = await firstRun(world);
    // The first replay explores nothing: the judge's one look makes it the Flow's judged whole run.
    const proving = world.arm();
    const again = await world.say("flow.createHere", { instruction: "Find the Atlas loans." }, "list my loans whose title has Atlas in it");
    expect(again.run?.name).toBe(first.run.name);
    expect(await world.ended(ANA, again.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId });
    expect(proving.decisions()).toEqual([]);
    expect(proving.judgeCalls()).toHaveLength(1);
    const model = world.arm();
    const third = await world.say("flow.createHere", { instruction: "Find the Atlas loans." }, WORDS);
    expect(await world.ended(ANA, third.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId, cost: { calls: 0, usd: 0 } });
    expect(model.asked()).toEqual([]);
    expect((await world.lastTurn())?.text).toBe("I ran the saved Flow, and it went exactly as the run you accepted, so no check was needed.");
  });

  it("runs the Flow it saved again from explore, by its FluxNode, when the person names no new goal", async () => {
    const world = await road();
    const first = await firstRun(world);
    const model = world.arm();
    const explored = await world.say("flow.explore", { flowId: first.result.flowId }, "Build it again");
    expect(explored.run?.name).toBe(first.run.name);
    expect(await world.ended(ANA, explored.run!.runId)).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId });
    expect(model.decisions()).toEqual([]);
  });
});
