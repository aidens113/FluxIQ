// The chat's work commands as FluxNode runs (t1114 I-5, D1, D2, D7), provider-free, with a fake FluxNode
// service and a fake registry port. Pinned: each command makes the exact run request; a task done before starts
// by name; the turn's answer carries the run as soon as it is under way; the thread is told how it ended; and
// no command calls the program endpoints the work used to go through.

import { describe, expect, it } from "vitest";
import { automationStudioConversationBoundFluxNodes, automationStudioConversationFluxNodeCaller, automationStudioConversationFluxNodeName } from "../../fluxnodes/index.ts";
import { fakeEnvironments, fakeFluxNodes, type FakeFluxNodes } from "../../fluxnodes/tests/fake-fluxnodes.ts";
import { AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT } from "../../instructions/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_COMMANDS } from "../catalog.ts";
import type { AutomationStudioConversationCommandCallResult, AutomationStudioConversationCommandContext } from "../command.ts";
import { executeAutomationStudioConversationCommand } from "../execute.ts";
import { automationStudioConversationCommandWork } from "../work.ts";

const PROJECT = "project.home";
const PAGE = "https://library.example/account";
const WORDS = "List my loans";
const NAME = automationStudioConversationFluxNodeName.ofWords(WORDS, PAGE);
const REMOVED = ["generate-flow-bootstrap-adaptation", "run-runtime-session", "create-flow", "save-flow-generation-instruction", "review-flow-adaptation"];

type Handler = (payload: Record<string, unknown>) => AutomationStudioConversationCommandCallResult;

function world(options: { handlers?: Record<string, Handler>; fluxNodes?: FakeFluxNodes; said?: string; paired?: boolean; runtime?: string; extra?: Partial<AutomationStudioConversationCommandContext> } = {}) {
  // The environment serving the project names its runtime; a kiosk's here, so nothing in the chat assumes the web.
  const environments = fakeEnvironments(options.runtime);
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
  const turns: Array<{ text: string; attachment: unknown }> = [];
  const fluxNodes = options.fluxNodes ?? fakeFluxNodes();
  const sessionId = options.paired ? "client-gateway:session.9" : "panel.session.1";
  const caller = automationStudioConversationFluxNodeCaller({ userId: "user.person", sessionId }, options.paired === true);
  const context: AutomationStudioConversationCommandContext = {
    port: {
      async call(endpoint, payload) {
        calls.push({ endpoint, payload });
        return options.handlers?.[endpoint]?.(payload) ?? { ok: false, error: `No fake for ${endpoint}.` };
      }
    },
    fluxNodes: automationStudioConversationBoundFluxNodes(fluxNodes, caller, environments),
    host: {
      async appendAutomationTurn(input) {
        turns.push({ text: input.text, attachment: input.attachment });
        return { turnId: `turn.${turns.length}` } as Awaited<ReturnType<AutomationStudioConversationCommandContext["host"]["appendAutomationTurn"]>>;
      },
      async pendingAsks() { return []; },
      async getAsk() { return null; },
      ...(options.said === undefined ? {} : { personWords: async () => ({ text: options.said!, saysWhatToDo: true }) })
    },
    projectId: PROJECT,
    conversationId: "conversation.1",
    sessionId,
    paired: options.paired === true,
    startLocation: PAGE,
    ...(options.said === undefined ? {} : { answerTurnId: "turn.answer" }),
    ...options.extra
  };
  const execute = async (capabilityId: string, args: Record<string, unknown>) => {
    const execution = await executeAutomationStudioConversationCommand({ command: AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get(capabilityId)!, context, arguments: args });
    await automationStudioConversationCommandWork.idle();
    return execution;
  };
  return { calls, turns, fluxNodes, caller, context, environments, execute };
}

const noRemovedCalls = (calls: Array<{ endpoint: string }>) => expect(calls.map((call) => call.endpoint).filter((endpoint) => REMOVED.includes(endpoint))).toEqual([]);

describe("flow.createHere as a FluxNode run", () => {
  it("starts the task's own spec with the turn's context, answers with the run, and tells the thread how it ended", async () => {
    const lane = world({ said: WORDS, handlers: { "get-task-known-flow": () => ({ ok: true, payload: {} }) }, extra: { taskActs: ["create_new"], humanness: 30, interpretationCostUsd: 0.001, interpretationCalls: 1, taskProcessing: null } });
    const execution = await lane.execute("flow.createHere", { instruction: "model's rewording" });
    expect(execution).toMatchObject({ capabilityId: "flow.createHere", status: "started", run: { runId: "fnr-1", name: NAME } });
    expect(lane.fluxNodes.started).toEqual([{
      caller: lane.caller,
      request: {
        spec: { name: NAME, runtime: "kiosk", goal: WORDS, start: PAGE, scope: { acts: ["change"] }, hasCheck: false },
        context: { home: { projectId: PROJECT }, conversationId: "conversation.1", confirmActs: "at_start", taskIdentity: "words", processing: null, interpretationSpend: { usd: 0.001, calls: 1 }, humanness: 30 },
        idempotencyKey: "chat.turn.answer"
      }
    }]);
    expect(lane.turns).toEqual([{ text: "I got what you asked for, and it was checked once against what you asked.", attachment: { kind: AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT, ref: "flow.createHere" } }]);
    noRemovedCalls(lane.calls);
  });

  it("names the runtime of the environment serving the person's project, whatever it is", async () => {
    const lane = world({ said: WORDS, runtime: "android", handlers: { "get-task-known-flow": () => ({ ok: true, payload: {} }) } });
    await lane.execute("flow.createHere", {});
    expect(lane.environments.asked).toEqual([PROJECT]);
    expect(lane.fluxNodes.started[0]?.request.spec).toMatchObject({ runtime: "android", start: PAGE });
  });

  it("starts nothing, and says why, when the project's environment names no runtime", async () => {
    const lane = world({ said: WORDS, runtime: "", handlers: { "get-task-known-flow": () => ({ ok: true, payload: {} }) } });
    const execution = await lane.execute("flow.createHere", {});
    expect(execution.run).toBeUndefined();
    expect(lane.fluxNodes.started).toEqual([]);
    expect(lane.turns[0]?.text).toMatch(/does not say what it runs on/u);
  });

  it("starts a task done before by its name, with no spec and no model call", async () => {
    const lane = world({ said: WORDS, fluxNodes: fakeFluxNodes({ registered: [NAME] }), handlers: { "get-task-known-flow": () => ({ ok: true, payload: { flowId: "flow.1" } }) } });
    await lane.execute("flow.createHere", {});
    expect(lane.fluxNodes.started.map((start) => start.request)).toEqual([{ name: NAME, context: expect.objectContaining({ taskIdentity: "words", home: { projectId: PROJECT } }), idempotencyKey: "chat.turn.answer" }]);
    expect(lane.calls.find((call) => call.endpoint === "get-task-known-flow")?.payload).toEqual({ projectId: PROJECT, instructionText: WORDS, startLocation: PAGE });
    noRemovedCalls(lane.calls);
  });

  it("registers the spec when the known task's FluxNode is not registered yet", async () => {
    const lane = world({ said: WORDS, handlers: { "get-task-known-flow": () => ({ ok: true, payload: { flowId: "flow.1" } }) } });
    await lane.execute("flow.createHere", {});
    expect(lane.fluxNodes.started.map((start) => start.request.spec?.name)).toEqual([NAME]);
  });

  it("carries an attached recording as evidence and a paired client's session", async () => {
    const recording = { ok: true, payload: { recording: { recordingId: "recording.1", description: "Find the loans.", endedAt: 10, metadata: { projectId: PROJECT } } } };
    const lane = world({ said: WORDS, paired: true, handlers: { "get-recording": () => recording, "get-task-known-flow": () => ({ ok: true, payload: {} }) }, extra: { attachedRecordingId: "recording.1" } });
    await lane.execute("flow.createHere", {});
    expect(lane.fluxNodes.started[0]?.request.context).toMatchObject({ evidence: { recordingIds: ["recording.1"] }, clientSessionId: "session.9" });
    expect(lane.fluxNodes.started[0]?.caller).toMatchObject({ via: "paired_client", actorSessionId: "client-gateway:session.9" });
  });

  it("refuses a recording it cannot use before anything starts", async () => {
    const lane = world({ said: WORDS, handlers: { "get-recording": () => ({ ok: false, error: "Recording not found." }) }, extra: { attachedRecordingId: "recording.1" } });
    const execution = await lane.execute("flow.createHere", {});
    expect(execution.run).toBeUndefined();
    expect(lane.fluxNodes.started).toEqual([]);
    expect(lane.turns[0]?.text).toContain("the recording you attached");
  });

  it("says a run that could not start, and how far it got, with no run in the answer", async () => {
    const lane = world({ said: WORDS, handlers: { "get-task-known-flow": () => ({ ok: true, payload: {} }) }, extra: { startLocation: null } });
    const execution = await lane.execute("flow.createHere", {});
    expect(execution).toMatchObject({ status: "started" });
    expect(execution.run).toBeUndefined();
    expect(lane.turns[0]?.text).toMatch(/nothing was open to start from/u);
  });

  it("says each ending plainly, none as a failure", async () => {
    for (const [ending, words] of [[{ status: "budget_out" as const }, /budget for this ran out/u], [{ status: "waiting_for_person" as const, waitingReason: "setup" as const, waitingFor: "Add a model key in settings." }, /^Add a model key in settings\.$/u]] as const) {
      const lane = world({ said: WORDS, fluxNodes: fakeFluxNodes({ endings: [ending] }), handlers: { "get-task-known-flow": () => ({ ok: true, payload: {} }) } });
      await lane.execute("flow.createHere", {});
      expect(lane.turns[0]?.text).toMatch(words);
    }
  });
});

describe("flow.explore as a FluxNode run", () => {
  it("runs the person's changed goal from the page on screen", async () => {
    const lane = world({ said: "List my holds" });
    await lane.execute("flow.explore", { flowId: "flow.1", instruction: "holds" });
    expect(lane.fluxNodes.started[0]?.request.spec).toMatchObject({ name: automationStudioConversationFluxNodeName.ofWords("List my holds", PAGE), goal: "List my holds", start: PAGE });
    noRemovedCalls(lane.calls);
  });

  it("runs the Flow itself as its FluxNode when no new goal is given, and reads nothing of it", async () => {
    const lane = world({ fluxNodes: fakeFluxNodes({ flows: { "flow.1": "market.cheapest" } }) });
    const execution = await lane.execute("flow.explore", { flowId: "flow.1" });
    expect(lane.fluxNodes.started.map((start) => start.request)).toEqual([{ flow: { flowId: "flow.1", start: PAGE }, context: expect.objectContaining({ home: { projectId: PROJECT }, taskIdentity: "words" }), idempotencyKey: expect.any(String) }]);
    expect(execution.run).toEqual({ runId: "fnr-1", name: "market.cheapest" });
    expect(lane.calls).toEqual([]);
  });
});

describe("run.execute as a FluxNode run", () => {
  it("runs the Flow as its FluxNode, which the FluxNode service resolves, with where the person is as its start", async () => {
    const lane = world({ fluxNodes: fakeFluxNodes({ flows: { "flow.1": "chat.loans" } }) });
    const execution = await lane.execute("run.execute", { flowId: "flow.1" });
    expect(execution.run).toEqual({ runId: "fnr-1", name: "chat.loans" });
    expect(lane.fluxNodes.started[0]?.request).toEqual({ flow: { flowId: "flow.1", start: PAGE }, context: { home: { projectId: PROJECT }, conversationId: "conversation.1", confirmActs: "at_start", taskIdentity: "words" }, idempotencyKey: expect.stringMatching(/^chat\./u) });
    // The chat reads nothing of the Flow: there is one resolution, the service's.
    expect(lane.calls).toEqual([]);
  });

  it("sends no start where nothing is open, and says plainly what the FluxNode service refused", async () => {
    const open = world({ fluxNodes: fakeFluxNodes({ flows: { "flow.1": "chat.loans" } }), extra: { startLocation: null } });
    await open.execute("run.execute", { flowId: "flow.1" });
    expect(open.fluxNodes.started[0]?.request.flow).toEqual({ flowId: "flow.1" });
    const gone = world();
    await gone.execute("run.execute", { flowId: "flow.gone" });
    expect(gone.fluxNodes.started).toEqual([]);
    expect(gone.turns[0]?.text).toMatch(/the run could not start: No Flow with the id given as flow\.flowId/u);
  });
});

describe("flow.improve as a FluxNode run (D7)", () => {
  it("saves the person's words as a run-time instruction, then runs the Flow as its FluxNode", async () => {
    const lane = world({ said: "It should also list holds", fluxNodes: fakeFluxNodes({ flows: { "flow.1": "market.cheapest" } }), handlers: { "save-flow-instruction": () => ({ ok: true }) } });
    const execution = await lane.execute("flow.improve", { flowId: "flow.1", change: "holds" });
    expect(lane.calls).toEqual([{ endpoint: "save-flow-instruction", payload: { projectId: PROJECT, flowId: "flow.1", title: "Improvement: It should also list holds", body: "It should also list holds", requirement: "required", tags: ["runtime"] } }]);
    expect(lane.fluxNodes.started.map((start) => start.request.flow)).toEqual([{ flowId: "flow.1", start: PAGE }]);
    expect(execution.run).toEqual({ runId: "fnr-1", name: "market.cheapest" });
    noRemovedCalls(lane.calls);
  });
});
