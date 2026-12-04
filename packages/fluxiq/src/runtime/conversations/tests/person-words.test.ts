// @fluxiq-test-group real-sql
// A build's instruction is the person's own words (t349).
//
// Lane A round 2 (`run-muylu4pp-f9cb2121`) saved the chat model's paraphrase
// of the person's message as the Flow's generation instruction. What is pinned
// here, through the real path a chat message takes -- the turn stored and read
// by a scripted chat model that paraphrases, Core's answer written, the command
// started from it -- is that create-here and explore run what the person wrote,
// whole, as their FluxNode run's goal (t1114 I-5), and improve saves it as the
// Flow's instruction; that a request spread over a question and its answer is
// all of the goal, and words before something was last done are not; and that a
// caller with no person turn gets the argument, marked as such, except an
// improvement, which is refused instead (t519).

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationStudioProjectDatabasePool } from "../../../framework/persistence/automation/index.ts";
import { parseAutomationStudioPanelCapabilities } from "../../../framework/automation-service/panel-capabilities/index.ts";
import { AutomationStudioConversations } from "../conversations.ts";
import { AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT, type AutomationStudioConversationModel } from "../instructions/index.ts";
import { automationStudioConversationBoundFluxNodes, automationStudioConversationFluxNodeCaller, automationStudioConversationFluxNodeName } from "../fluxnodes/index.ts";
import { fakeEnvironments, fakeFluxNodes } from "../fluxnodes/tests/fake-fluxnodes.ts";
import {
  AUTOMATION_STUDIO_CONVERSATION_COMMANDS,
  automationStudioConversationCommandVocabulary,
  automationStudioConversationCommandWork,
  executeAutomationStudioConversationCommand,
  startAutomationStudioConversationCommand,
  type AutomationStudioConversationCommandCallResult,
  type AutomationStudioConversationCommandContext
} from "../commands/index.ts";

let rootDir = "";
let pool: AutomationStudioProjectDatabasePool | undefined;
const PROJECT = "project.verbatim";
const PAGE = "https://shop.example/kettles";
const FLOWS = [{ flowId: "flow.kettle", name: "Kettles" }];
const QUICK = { attemptTimeoutMs: 1_000, deadlineMs: 2_000, backoffMs: 1 };
const CAPABILITIES = automationStudioConversationCommandVocabulary(parseAutomationStudioPanelCapabilities(["flow.createHere", "flow.explore", "flow.improve", "run.execute"].map((id) => ({ id }))));

type Call = { endpoint: string; payload: Record<string, unknown> };

/**
 * Every registry call answers as the panel's would, and the FluxNode service is a fake that records each run:
 * what a run's goal was, which Flow ran as itself, and what an improvement saved, is what is pinned.
 */
function fakePort() {
  const calls: Call[] = [];
  const answers: Record<string, AutomationStudioConversationCommandCallResult> = {
    "save-flow-instruction": { ok: true, payload: { instruction: { instructionId: "instruction.2" } } },
    "get-task-known-flow": { ok: true, payload: {} }
  };
  // The kettle Flow runs as its FluxNode when it is named (`flow`), with the goal it already holds.
  const runs = fakeFluxNodes({ flows: { "flow.kettle": "chat.kettle" } });
  return {
    calls,
    runs,
    saved: () => calls.filter((call) => call.endpoint === "save-flow-instruction"),
    /** Each new goal a run was given, as the person's words: a goal doubles its braces, and none of these words have any. */
    goals: () => runs.started.flatMap((start) => (start.request.spec ? [start.request.spec.goal] : [])),
    /** Each Flow run as itself, with the goal it already holds. */
    ranFlows: () => runs.started.flatMap((start) => (start.request.flow ? [start.request.flow.flowId] : [])),
    fluxNodes: automationStudioConversationBoundFluxNodes(runs, automationStudioConversationFluxNodeCaller({ userId: "user.person", sessionId: "session.person" }, false), fakeEnvironments()),
    port: {
      async call(endpoint: string, payload: Record<string, unknown>) {
        calls.push({ endpoint, payload });
        return answers[endpoint] ?? { ok: false, error: `No fake for ${endpoint}.` };
      }
    }
  };
}

/** A chat model that answers each message with the next scripted decision: here, a paraphrase in the command's argument. */
function paraphrasing(answers: unknown[]): AutomationStudioConversationModel {
  return { name: "scripted-paraphraser", decide: async () => answers.shift() ?? { reply: "Nothing to do." } };
}

async function chat(answers: unknown[]) {
  pool = new AutomationStudioProjectDatabasePool({ rootDir });
  const conversations = new AutomationStudioConversations(pool).bindModel(paraphrasing(answers));
  const { conversationId } = await conversations.openConversation({ projectId: PROJECT, subject: { kind: "project", id: PROJECT }, title: null });
  const fake = fakePort();
  const context: AutomationStudioConversationCommandContext = { port: fake.port, fluxNodes: fake.fluxNodes, host: conversations, projectId: PROJECT, conversationId, sessionId: "session.person", paired: false, startLocation: PAGE };
  /** One message, as the append-turn handler takes it: read, answered, and the command it chose started. */
  const say = async (text: string) => {
    const answer = await conversations.respondToPersonTurn({ projectId: PROJECT, conversationId, text, actorId: "user.person", capabilities: CAPABILITIES, flows: FLOWS, onScreen: { pageUrl: PAGE }, limits: QUICK });
    const execution = await startAutomationStudioConversationCommand({ response: answer.response, context });
    await automationStudioConversationCommandWork.idle();
    return { answer, execution };
  };
  return { conversations, conversationId, context, say, ...fake };
}

describe("a build's instruction is the person's own words", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "automation-studio-person-words-test-"));
  });

  afterEach(async () => {
    await automationStudioConversationCommandWork.idle();
    automationStudioConversationCommandWork.takeUnreported();
    if (pool) {
      await pool.closeAll();
      pool = undefined;
    }
    await rm(rootDir, { recursive: true, force: true });
  });

  it("create-here runs the person's message, not the chat model's paraphrase, and names its FluxNode from it", async () => {
    const message = "Go through the kettles on this page, find every blue one under 30 dollars, and tell me the cheapest one's price. Also, thanks!";
    const world = await chat([{ do: "flow.createHere", with: { instruction: "Find cheap blue kettles." } }]);
    const { execution } = await world.say(message);
    expect(execution).toMatchObject({ capabilityId: "flow.createHere", status: "started" });
    // Kept whole, the thanks included: a span of it is not guessed at.
    expect(world.goals()).toEqual([message]);
    expect(world.runs.started[0]?.request.spec?.name).toBe(automationStudioConversationFluxNodeName.ofWords(message, PAGE));
  });

  it("explore runs the person's message as the changed goal when the model says the goal changed", async () => {
    const message = "Actually, collect the towel prices instead of the kettles";
    const world = await chat([{ do: "flow.explore", with: { flowId: "flow.kettle", instruction: "Collect towel prices." } }]);
    await world.say(message);
    expect(world.goals()).toEqual([message]);
  });

  it("explore runs the Flow with its saved goal when the model leaves the goal as it is", async () => {
    const world = await chat([{ do: "flow.explore", with: { flowId: "flow.kettle" } }]);
    await world.say("Build it again by trying it on the site");
    expect(world.ranFlows()).toEqual(["flow.kettle"]);
    expect(world.goals()).toEqual([]);
    expect(world.saved()).toEqual([]);
  });

  it("explore keeps the saved goal when the person only asked to build, whatever goal the model wrote", async () => {
    const world = await chat([{ do: "flow.explore", with: { flowId: "flow.kettle", instruction: "Collect every kettle price on the site." } }]);
    await world.say("Build it again");
    expect(world.ranFlows()).toEqual(["flow.kettle"]);
    expect(world.goals()).toEqual([]);
    expect(world.saved()).toEqual([]);
  });

  it("improve saves the person's message as the required instruction, titled from it", async () => {
    const message = "It should also read each kettle's star rating and skip anything under four stars";
    const world = await chat([{ do: "flow.improve", with: { flowId: "flow.kettle", change: "Read ratings." } }]);
    await world.say(message);
    expect(world.saved()).toEqual([{ endpoint: "save-flow-instruction", payload: { projectId: PROJECT, flowId: "flow.kettle", title: "Improvement: It should also read each kettle's star rating and skip anything und...", body: message, requirement: "required", tags: ["runtime"] } }]);
    // Then the Flow runs as itself, with the instruction beside its goal (D7), and no new goal.
    expect(world.ranFlows()).toEqual(["flow.kettle"]);
    expect(world.goals()).toEqual([]);
  });

  it("saves every person turn of a request spread over Core's question back and its answer, without the assistant's words", async () => {
    const world = await chat([
      { ask: "Which shop should it look at, and how many kettles?" },
      { do: "flow.createHere", with: { instruction: "Collect the first ten kettle prices from this shop." } }
    ]);
    await world.say("Make me an automation that collects kettle prices");
    await world.say("This shop, and only the first ten");
    expect(world.goals()).toEqual(["Make me an automation that collects kettle prices\n\nThis shop, and only the first ten"]);
  });

  it("keeps the request open across Core's question back however it is worded", async () => {
    const world = await chat([
      { ask: "Tell me which shop it should look at" },
      { do: "flow.createHere", with: { instruction: "Collect kettle prices from this shop." } }
    ]);
    await world.say("Make me an automation that collects kettle prices");
    await world.say("This shop");
    expect(world.goals()).toEqual(["Make me an automation that collects kettle prices\n\nThis shop"]);
  });

  it("closes the request on a plain answer, even one that ends in a question", async () => {
    const message = "Make one that collects the first ten kettle prices on this page";
    const world = await chat([
      { intent: "conversation", reply: "I can build, run and improve automations here. Want me to build one?" },
      { do: "flow.createHere", with: { instruction: "Collect ten kettle prices." } }
    ]);
    await world.say("What can you do?");
    await world.say(message);
    expect(world.goals()).toEqual([message]);
  });

  it("closes the request on Core's announcement of a command it took the words as", async () => {
    const message = "Now make one that finds bath towels under 10 dollars";
    const world = await chat([
      { do: "run.execute", with: { flowId: "flow.kettle" } },
      { do: "flow.createHere", with: { instruction: "Find towels." } }
    ]);
    // Read and announced, but not started, so no result of it is in the thread before the next message.
    await world.conversations.respondToPersonTurn({ projectId: PROJECT, conversationId: world.conversationId, text: "Run my kettle automation please", actorId: "user.person", capabilities: CAPABILITIES, flows: FLOWS, onScreen: { pageUrl: PAGE }, limits: QUICK });
    await world.say(message);
    expect(world.goals()).toEqual([message]);
  });

  it("reads a turn written before decisions were recorded the way it always was, keeping the request open across it", async () => {
    const world = await chat([{ do: "flow.createHere", with: { instruction: "Collect kettle prices from this shop." } }]);
    await world.conversations.appendTurn({ projectId: PROJECT, conversationId: world.conversationId, text: "Make me an automation that collects kettle prices" });
    // Core's turn with nothing recorded on it, as every turn written before the column was.
    await world.conversations.appendAutomationTurn({ projectId: PROJECT, conversationId: world.conversationId, text: "Tell me which shop it should look at", ask: null, attachment: null });
    await world.say("This shop");
    expect(world.goals()).toEqual(["Make me an automation that collects kettle prices\n\nThis shop"]);
  });

  it("leaves out a question Core answered without asking anything back", async () => {
    const message = "Create a flow that lists the name and price of the first three kettles on this page";
    const world = await chat([
      { intent: "conversation", reply: "I can build, run and improve automations from this page. Tell me what you want in your own words." },
      { do: "flow.createHere", with: { instruction: "List three kettles." } }
    ]);
    await world.say("What can you do?");
    await world.say(message);
    expect(world.goals()).toEqual([message]);
  });

  it("leaves out a question answered without the model, so the build's instruction and name are the build request alone", async () => {
    // t728 F3: the headed chat check asks "What can you do?" and then types a
    // build, with no model key. Core answered the question with its list of
    // what it can do, and the build then saved "What can you do?\n\nCreate a
    // flow ..." as its instruction and named the Flow "What can you do?".
    pool = new AutomationStudioProjectDatabasePool({ rootDir });
    const conversations = new AutomationStudioConversations(pool);
    const { conversationId } = await conversations.openConversation({ projectId: PROJECT, subject: { kind: "project", id: PROJECT }, title: null });
    const fake = fakePort();
    const context: AutomationStudioConversationCommandContext = { port: fake.port, fluxNodes: fake.fluxNodes, host: conversations, projectId: PROJECT, conversationId, sessionId: "session.person", paired: false, startLocation: PAGE };
    const say = async (text: string) => {
      const answer = await conversations.respondToPersonTurn({ projectId: PROJECT, conversationId, text, actorId: "user.person", capabilities: CAPABILITIES, flows: FLOWS, onScreen: { pageUrl: PAGE }, limits: QUICK });
      await startAutomationStudioConversationCommand({ response: answer.response, context });
      await automationStudioConversationCommandWork.idle();
      return answer;
    };
    const asked = await say("What can you do?");
    expect(asked.response?.decision.kind).toBe("reply");
    const message = "Create a flow that lists the name and price of the first three kettles on this page";
    const built = await say(message);
    expect(built.response?.source).toBe("closest_match");
    expect(fake.goals()).toEqual([message]);
  });

  it("leaves out what was said before something was last done in the thread", async () => {
    const world = await chat([
      { intent: "conversation", reply: "Running it." },
      { do: "flow.createHere", with: { instruction: "Find towels." } }
    ]);
    await world.say("Run my kettle automation please");
    // The panel records what it ran, as it does after running a capability itself.
    await world.conversations.appendTurn({ projectId: PROJECT, conversationId: world.conversationId, text: "Started the run.", attachment: { kind: AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT, ref: "run.execute" } });
    await world.say("Now make one that finds bath towels under 10 dollars");
    expect(world.goals()).toEqual(["Now make one that finds bath towels under 10 dollars"]);
  });

  it("marks the outcome as the person's words when a person turn started the command", async () => {
    const world = await chat([{ do: "flow.createHere", with: { instruction: "Find cheap kettles." } }]);
    // Read and answered, but run here directly rather than started, so its outcome can be read.
    const answer = await world.conversations.respondToPersonTurn({ projectId: PROJECT, conversationId: world.conversationId, text: "Find every kettle under 30 dollars on this page", actorId: "user.person", capabilities: CAPABILITIES, flows: FLOWS, onScreen: { pageUrl: PAGE }, limits: QUICK });
    const outcome = await AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get("flow.createHere")!.run({ ...world.context, answerTurnId: answer.response!.turnId }, { instruction: "Find cheap kettles." });
    expect(outcome.instructionFrom).toBe("person");
    expect(world.goals()).toEqual(["Find every kettle under 30 dollars on this page"]);
  });

  it("falls back to the argument for a caller with no person turn, and says so", async () => {
    const world = await chat([]);
    const outcome = await AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get("flow.createHere")!.run(world.context, { instruction: "Find cheap kettles." });
    expect(world.goals()).toEqual(["Find cheap kettles."]);
    expect(outcome.instructionFrom).toBe("argument");

    // An improvement is the one command that does not fall back (t519): with no person turn it is refused, and saves nothing.
    const improved = await AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get("flow.improve")!.run(world.context, { flowId: "flow.kettle", change: "Read ratings." });
    expect(improved.status).toBe("failed");
    expect(improved.instructionFrom).toBeUndefined();
    expect(world.saved().map((call) => call.payload.body)).not.toContain("Read ratings.");

    // Run through the executor with no turn of Core's to anchor on: the same fallback.
    await executeAutomationStudioConversationCommand({ command: AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get("flow.explore")!, context: world.context, arguments: { flowId: "flow.kettle", instruction: "Collect towel prices." } });
    await automationStudioConversationCommandWork.idle();
    expect(world.goals().at(-1)).toBe("Collect towel prices.");
  });
});
