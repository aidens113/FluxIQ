// @fluxiq-test-group real-sql
// The browser extension's chat, end to end in Core, as FluxNode runs (t1114 I-5): what the extension's relay sends
// (`background/panel/conversation-relay.ts`: capability ids only, and the page the person is on) reaches the real
// `append-turn` endpoint, Core's reading of the message chooses the work, and the work is a run of the person's own
// on the FluxNode service a server builds. The answer carries the run, so the extension follows its events.
//
// Only the edges are fake: the chat's own reading is a scripted conversation model, and the run's model and site are
// the lending library's (`runtime/conversations/fluxnodes/tests/chat-world.ts`). The caller is what a paired
// extension's token becomes (`apps/web/src/lib/program-route.ts`, `pairedClientActor`): the approving person, under
// a `client-gateway:` session, with only the four permissions a token may hold.

import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../_shared/api.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation.ts";
import { complete } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { findLoans } from "../../../../framework/automation-service/service/fluxnode/tests/library-lane.ts";
import { automationStudioConversationCommandWork, automationStudioConversationFluxNodeCaller, automationStudioConversationFluxNodeName, type AutomationStudioConversationModel } from "../../../../runtime/conversations/index.ts";
import { CHAT_WORLD_PROCESSING, chatWorld } from "../../../../runtime/conversations/fluxnodes/tests/chat-world.ts";
import { registerAutomationStudioApi } from "../handlers/index.ts";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 600_000 });

const PAIRED: ProgramApiActor = { sessionId: "client-gateway:gw-test", userId: "user.person", roleId: "operator", permissions: ["programs.read", "programs.write", "runtime.control", "flows.write"] };
const PERSON = automationStudioConversationFluxNodeCaller(PAIRED, true);
const EXTENSION_CAPABILITIES = ["flow.createHere", "flow.describe", "flow.explore", "flow.improve", "run.execute", "ask.answer"].map((id) => ({ id }));
const WORDS = "List my loans whose title has Atlas in it.";
/**
 * The page the extension is on. `append-turn` reads a web page's address as what is on screen, and the library has no
 * step that opens a start place, so a Flow its first run explored is not saved whole and a later run explores again:
 * these cases pin the chat's road to the run, and `answer-first-chat-road.test.ts` pins the zero-call replay.
 */
const PAGE = "https://library.example/account";
const ACHIEVED = "I got what you asked for, and it was checked once against what you asked.";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await automationStudioConversationCommandWork.idle();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Answer = { turn: { turnId: string }; response: { source?: string; decision: { kind: string; invocation?: { capabilityId: string } }; execution: { status: string; run?: { runId: string; name: string } } | null; run?: { runId: string; name: string } } | null; problem: string | null };

/** The extension's chat on a real Core: the chat's reading answers from `readings`, in order, and counts each time it is asked. */
async function extension() {
  // Started at its spec's start, as Core's default does: the page's origin is part of the task's key on both sides.
  const lane = await chatWorld(cleanups, {
    actor: PAIRED,
    startsAtSpecStart: true,
    registryOf: (service) => {
      const registry = new GlobalProgramApiRegistry();
      registerAutomationStudioApi(registry, service);
      return registry;
    }
  });
  const readings: unknown[] = [];
  const read: string[] = [];
  const model: AutomationStudioConversationModel = {
    name: "scripted-reading",
    decide: async (request) => {
      read.push(request.message);
      return readings.shift();
    }
  };
  lane.service.conversations.bindModel(model);
  /** One message, as the relay sends it, in `conversationId`'s thread; the work it starts is left to end. */
  const send = async (text: string, conversationId = lane.conversationId) => {
    const answered = await lane.call(AUTOMATION_STUDIO_ENDPOINTS.appendConversationTurn, { projectId: lane.project.id, conversationId, text, capabilities: EXTENSION_CAPABILITIES, onScreen: { pageUrl: PAGE } });
    if (!answered.ok) throw new Error(`append-turn refused: ${answered.error}`);
    await automationStudioConversationCommandWork.idle();
    return answered.payload as Answer;
  };
  const lastTurn = async (conversationId = lane.conversationId) => (await lane.service.conversations.getConversation({ projectId: lane.project.id, conversationId }))?.turns.at(-1);
  return { ...lane, readings, read, send, lastTurn };
}

describe("the extension's chat, end to end in Core, as FluxNode runs", () => {
  it("does a job the person only described, as a run of their own, and answers with the run", async () => {
    const chat = await extension();
    chat.readings.push({ do: "flow.createHere", with: { instruction: "Find the Atlas loans." }, ...CHAT_WORLD_PROCESSING });
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const answer = await chat.send(WORDS);
    const name = automationStudioConversationFluxNodeName.ofWords(WORDS, PAGE);
    expect(answer.response).toMatchObject({ decision: { kind: "invoke", invocation: { capabilityId: "flow.createHere" } }, execution: { status: "started", run: { name } }, run: { name } });
    const result = await chat.ended(PERSON, answer.response!.run!.runId);
    expect(result).toMatchObject({ status: "achieved", path: "explored", projectId: chat.project.id });
    // The person's own words are the goal, whatever the reading wrote.
    expect((await chat.service.getFlow(chat.project.id, result.flowId)).metadata?.fluxNode).toMatchObject({ spec: { goal: WORDS } });
    expect(await chat.lastTurn()).toMatchObject({ text: ACHIEVED, attachment: { kind: "panel-capability-result", ref: "flow.createHere" } });
  });

  it("starts the same words again with no reading: the task's FluxNode, by name, on the Flow it saved", async () => {
    const chat = await extension();
    chat.readings.push({ do: "flow.createHere", with: { instruction: "Find the Atlas loans." }, ...CHAT_WORLD_PROCESSING });
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const first = await chat.send(WORDS);
    const before = await chat.ended(PERSON, first.response!.run!.runId);
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const again = await chat.send(WORDS);
    // The chat's reading was asked once, for the first message: the same words skip it.
    expect(chat.read).toEqual([WORDS]);
    expect(again.response).toMatchObject({ source: "known_task", run: { name: first.response!.run!.name } });
    expect(await chat.ended(PERSON, again.response!.run!.runId)).toMatchObject({ status: "achieved", flowId: before.flowId });
  });

  it("runs an automation from its own chat, where \"run it\" means that automation", async () => {
    const chat = await extension();
    chat.readings.push({ do: "flow.createHere", with: { instruction: "Find the Atlas loans." }, ...CHAT_WORLD_PROCESSING });
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const first = await chat.send(WORDS);
    const saved = await chat.ended(PERSON, first.response!.run!.runId);
    const thread = await chat.service.conversations.openConversation({ projectId: chat.project.id, subject: { kind: "flow", id: saved.flowId }, title: null, conversationId: "conversation.loans" });
    chat.readings.push({ do: "run.execute", with: { flowId: saved.flowId } });
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const ran = await chat.send("run it", thread.conversationId);
    expect(ran.response).toMatchObject({ decision: { invocation: { capabilityId: "run.execute" } }, run: { name: first.response!.run!.name } });
    expect(await chat.ended(PERSON, ran.response!.run!.runId)).toMatchObject({ status: "achieved", flowId: saved.flowId });
    expect((await chat.lastTurn(thread.conversationId))?.attachment).toEqual({ kind: "panel-capability-result", ref: "run.execute" });
  });

  it("improves an automation: the person's words saved on it as an instruction, then a run of its FluxNode with them", async () => {
    const chat = await extension();
    chat.readings.push({ do: "flow.createHere", with: { instruction: "Find the Atlas loans." }, ...CHAT_WORLD_PROCESSING });
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans.")] });
    const first = await chat.send(WORDS);
    const saved = await chat.ended(PERSON, first.response!.run!.runId);
    const change = "It should also say when each loan is due.";
    chat.readings.push({ do: "flow.improve", with: { flowId: saved.flowId, change: "Add due dates." }, ...CHAT_WORLD_PROCESSING });
    chat.arm({ script: [findLoans("Atlas"), complete("Found the loans, with their due dates.")] });
    const improved = await chat.send(change);
    expect(improved.response).toMatchObject({ decision: { invocation: { capabilityId: "flow.improve" } }, run: { name: first.response!.run!.name } });
    expect(await chat.ended(PERSON, improved.response!.run!.runId)).toMatchObject({ status: "achieved", flowId: saved.flowId });
    const instructions = await chat.service.getFlowInstructionSet({ projectId: chat.project.id, flowId: saved.flowId });
    expect(instructions.filter((instruction) => instruction.body === change)).toEqual([expect.objectContaining({ requirement: "required", tags: ["runtime"] })]);
    // Its goal is still the one task: the instruction is the Flow's, not a second goal.
    expect(instructions.filter((instruction) => instruction.tags?.includes("generation")).map((instruction) => instruction.body)).toEqual([WORDS]);
  });
});
