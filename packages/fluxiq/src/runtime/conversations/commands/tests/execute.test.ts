// @fluxiq-test-group real-sql
// Conversation commands run against a real thread, with the registry faked at
// the port and the FluxNode service by a fake. What is pinned: a confirmation
// shows what it does before it asks, and a yes runs exactly what it asked
// about; long work answers `started` and writes its result later as a
// `panel-capability-result` turn; the work's own questions and activity land in
// the chat thread; a waiting question is answered from the person's words; a
// command that throws is a failed result in the thread. What each work
// command sends the FluxNode service is pinned in `fluxnode-commands.test.ts`.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { automationStudioActivityHub, emitAutomationStudioActivity, runWithAutomationStudioActivity } from "../../../automation-activity/index.ts";
import { AutomationStudioProjectDatabasePool } from "../../../../framework/persistence/automation/index.ts";
import { AutomationStudioConversations } from "../../conversations.ts";
import { AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT } from "../../instructions/index.ts";
import type { AutomationStudioConversationCommandCallResult, AutomationStudioConversationCommandContext } from "../command.ts";
import { AUTOMATION_STUDIO_CONVERSATION_COMMANDS } from "../catalog.ts";
import { AUTOMATION_STUDIO_CONVERSATION_COMMAND_ASK_PREFIX, AUTOMATION_STUDIO_CONVERSATION_COMMAND_ATTACHMENT } from "../confirmation.ts";
import { runConfirmedAutomationStudioConversationCommand } from "../confirmed.ts";
import { executeAutomationStudioConversationCommand } from "../execute.ts";
import { automationStudioConversationCommandWork } from "../work.ts";
import { automationStudioConversationBoundFluxNodes, automationStudioConversationFluxNodeCaller, type AutomationStudioConversationFluxNodes } from "../../fluxnodes/index.ts";
import { fakeEnvironments, fakeFluxNodes } from "../../fluxnodes/tests/fake-fluxnodes.ts";

// **Nothing here is timed but vitest's watchdog (t616).** Under a full sweep
// three tests of "in candidate authoring mode" failed that pass alone; loaded
// runs (six copies beside sixteen CPU-bound processes, or this directory with
// service/project-build three at once) failed from 4 to 14 of these tests, every
// one on the 15 s per-test timeout. No test waits on a clock: each command runs
// against a real thread whose pool opens and closes the project database on
// every operation, which takes 0.5-1 s quiet and 15-23 s on a loaded machine.
// The watchdog is wide so it only stops a hang; it measures nothing.
vi.setConfig({ testTimeout: 120_000 });

// Its own directory per case: a fixed path under the working directory was
// shared by every run of this file in the checkout, so two runs at once
// deleted and overwrote each other's data.
let rootDir = "";
const PROJECT = "project.commands";
const PAGE = "https://shop.example/kettles?q=blue&token=secret#top";

type Handler = (payload: Record<string, unknown>) => AutomationStudioConversationCommandCallResult | Promise<AutomationStudioConversationCommandCallResult>;

let pool: AutomationStudioProjectDatabasePool | undefined;

function openConversations(): AutomationStudioConversations {
  pool = new AutomationStudioProjectDatabasePool({ rootDir });
  return new AutomationStudioConversations(pool);
}

function fakePort(handlers: Record<string, Handler>) {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
  return {
    calls,
    port: {
      async call(endpoint: string, payload: Record<string, unknown>): Promise<AutomationStudioConversationCommandCallResult> {
        calls.push({ endpoint, payload });
        const handler = handlers[endpoint];
        return handler ? handler(payload) : { ok: false, error: `No fake for ${endpoint}.` };
      }
    }
  };
}

async function chat(conversations: AutomationStudioConversations): Promise<string> {
  const thread = await conversations.openConversation({ projectId: PROJECT, subject: { kind: "project", id: PROJECT }, title: null, conversationId: "conversation.chat" });
  return thread.conversationId;
}

function contextFor(conversations: AutomationStudioConversations, conversationId: string, port: AutomationStudioConversationCommandContext["port"], extra: Partial<AutomationStudioConversationCommandContext> = {}, fluxNodes: AutomationStudioConversationFluxNodes = fakeFluxNodes()): AutomationStudioConversationCommandContext {
  const fluxNodesOfPerson = automationStudioConversationBoundFluxNodes(fluxNodes, automationStudioConversationFluxNodeCaller({ userId: "user.person", sessionId: "session.person" }, false), fakeEnvironments());
  return { port, fluxNodes: fluxNodesOfPerson, host: conversations, projectId: PROJECT, conversationId, sessionId: "session.person", paired: false, startLocation: PAGE, ...extra };
}

/**
 * The person's message and Core's answer to it, as the chat writes them before
 * a command starts. A command reads what the person said from the turns before
 * that answer (`../person-words.ts`), so the instruction it saves is theirs.
 */
async function personAsked(conversations: AutomationStudioConversations, conversationId: string, text: string): Promise<Partial<AutomationStudioConversationCommandContext>> {
  await conversations.appendTurn({ projectId: PROJECT, conversationId, text });
  const answer = await conversations.appendAutomationTurn({ projectId: PROJECT, conversationId, text: "I'll make you a new automation for this.", ask: null, attachment: null });
  return { answerTurnId: answer.turnId };
}

async function turnsOf(conversations: AutomationStudioConversations, conversationId: string) {
  return (await conversations.getConversation({ projectId: PROJECT, conversationId }))?.turns ?? [];
}

const command = (id: string) => {
  const found = AUTOMATION_STUDIO_CONVERSATION_COMMANDS.get(id);
  if (!found) throw new Error(`No command ${id}`);
  return found;
};

const REVIEW_OK: Handler = (payload) => ({ ok: true, payload: { adaptation: { adaptationId: payload.adaptationId, status: payload.action === "apply" ? "applied" : "validated" } } });

describe("conversation commands", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "automation-studio-conversation-commands-test-"));
  });

  afterEach(async () => {
    await automationStudioConversationCommandWork.idle();
    automationStudioConversationCommandWork.takeUnreported();
    if (pool) {
      await pool.closeAll();
      pool = undefined;
    }
    await rm(rootDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it("shows what a confirmed change does just before asking, where the client can draw it", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const context = contextFor(conversations, conversationId, fakePort({}).port);
    const said = (paired: boolean) => executeAutomationStudioConversationCommand({
      command: {
        background: false,
        capability: { id: "flow.show", title: "Show", summary: "Shows.", group: "Flows", control: "", arguments: [], phrases: [], consequences: [], reauthorizes: false },
        run: async () => ({ status: "done", summary: "Worked it out.", confirm: { text: "Apply it?", capabilityId: "adaptation.apply", arguments: { flowId: "flow.1", adaptationId: "adaptation.1" }, consequences: ["modify_existing"], control: "Apply", shows: { text: "The change.", attachment: { kind: "flow-graph-diff", ref: "flow.1:adaptation.1" } } } })
      },
      context: { ...context, paired },
      arguments: {}
    });
    await said(false);
    let turns = await turnsOf(conversations, conversationId);
    expect(turns.map((turn) => turn.text).slice(-2)).toEqual(["The change.", "Apply it?"]);
    expect(turns.at(-2)!.attachment).toEqual({ kind: "flow-graph-diff", ref: "flow.1:adaptation.1" });
    await said(true);
    turns = await turnsOf(conversations, conversationId);
    expect(turns.filter((turn) => turn.text === "The change.")).toHaveLength(1);
  });

  it("routes the work's own questions and activity into the chat thread", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const seen: ClientGatewayActivity[] = [];
    const unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
    const { port } = fakePort({ "get-task-known-flow": () => ({ ok: true, payload: {} }) });
    // What a run does when it has a question: open the Flow's thread by subject, with no id, and say something in it.
    const runs = fakeFluxNodes();
    const working: AutomationStudioConversationFluxNodes = {
      ...runs,
      async start(caller, request) {
        await conversations.writerFor({ projectId: PROJECT, subject: { kind: "flow", id: "flow.kettle" } }).say("May I press Subscribe?");
        await runWithAutomationStudioActivity({ kind: "build", id: "build.1", projectId: PROJECT, flowId: "flow.kettle" }, async () => {
          emitAutomationStudioActivity({ phase: "thinking", label: "Looking at the page" });
        });
        return await runs.start(caller, request);
      }
    };
    try {
      await executeAutomationStudioConversationCommand({ command: command("flow.createHere"), context: contextFor(conversations, conversationId, port, {}, working), arguments: { instruction: "Subscribe me" } });
      await automationStudioConversationCommandWork.idle();
    } finally {
      unsubscribe();
    }

    const turns = await turnsOf(conversations, conversationId);
    expect(turns.map((turn) => turn.text)).toContain("May I press Subscribe?");
    expect(await conversations.listConversations({ projectId: PROJECT })).toHaveLength(1);
    expect(seen.find((event) => event.label === "Looking at the page")?.conversationId).toBe(conversationId);
    // Outside the command, the same code opens the Flow's own thread as before.
    const outside = await conversations.writerFor({ projectId: PROJECT, subject: { kind: "flow", id: "flow.kettle" } }).say("Later.");
    expect(outside.conversationId).not.toBe(conversationId);
  });

  it("sets the change aside on a no, and runs nothing on a yes whose question it cannot read", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const { port, calls } = fakePort({ "review-flow-adaptation": REVIEW_OK });
    const context = contextFor(conversations, conversationId, port);
    const ask = (askId: string, ref: string) => conversations.appendAutomationTurn({
      projectId: PROJECT, conversationId, text: "Apply?", attachment: { kind: AUTOMATION_STUDIO_CONVERSATION_COMMAND_ATTACHMENT, ref },
      ask: { askId, kind: "confirm", parks: false, timeoutMs: null, onTimeout: null, options: null, routes: null, consequences: ["modify_existing"], missing: null, control: null, permissionRequest: null }
    });
    const good = Buffer.from(JSON.stringify({ capabilityId: "adaptation.apply", arguments: { flowId: "flow.1", adaptationId: "adaptation.1" } })).toString("base64url");
    const denied = await ask("conversation-command.no", good);
    // A declined change is rejected, not left waiting: a waiting change refuses the Flow's next build.
    const setAside = await runConfirmedAutomationStudioConversationCommand({ ask: await conversations.answerAsk({ projectId: PROJECT, askId: "conversation-command.no", kind: "deny" }), attachment: denied.attachment, context });
    expect(setAside).toMatchObject({ capabilityId: "adaptation.reject", status: "done" });
    expect(calls.map((call) => [call.endpoint, call.payload.action])).toEqual([["review-flow-adaptation", "reject"]]);
    calls.length = 0;

    const unknown = Buffer.from(JSON.stringify({ capabilityId: "flow.delete", arguments: { flowId: "flow.1" } })).toString("base64url");
    const risky = await ask("conversation-command.delete", unknown);
    const refused = await runConfirmedAutomationStudioConversationCommand({ ask: await conversations.answerAsk({ projectId: PROJECT, askId: "conversation-command.delete", kind: "grant" }), attachment: risky.attachment, context });
    expect(refused).toMatchObject({ status: "failed" });
    // A no to a question whose meaning is not one Core sets aside does nothing.
    const other = await ask("conversation-command.other", unknown);
    expect(await runConfirmedAutomationStudioConversationCommand({ ask: await conversations.answerAsk({ projectId: PROJECT, askId: "conversation-command.other", kind: "deny" }), attachment: other.attachment, context })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("describes a Flow in the request and answers done", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const { port, calls } = fakePort({ "save-flow-generation-instruction": () => ({ ok: true }) });
    const execution = await executeAutomationStudioConversationCommand({ command: command("flow.describe"), context: contextFor(conversations, conversationId, port, await personAsked(conversations, conversationId, "Check kettle prices daily")), arguments: { flowId: "flow.kettle", instruction: "Check kettle prices daily" } });
    expect(execution).toEqual({ capabilityId: "flow.describe", status: "done", summary: "Saved what this Flow should do.", flowId: "flow.kettle" });
    expect(calls).toEqual([{ endpoint: "save-flow-generation-instruction", payload: { projectId: PROJECT, flowId: "flow.kettle", authSessionId: "session.person", instruction: "Check kettle prices daily" } }]);
    expect((await turnsOf(conversations, conversationId)).find(turn => turn.attachment?.kind === AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT)?.attachment).toEqual({ kind: AUTOMATION_STUDIO_PANEL_CAPABILITY_RESULT_ATTACHMENT, ref: "flow.describe" });
  });

  it("answers the thread's waiting question from the person's words, and never grants a delete by typing", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const { port, calls } = fakePort({
      "answer-ask": async (payload) => ({ ok: true, payload: { ask: await conversations.answerAsk({ projectId: PROJECT, askId: String(payload.askId), kind: payload.kind as "grant" | "deny" | "choice", ...(typeof payload.value === "string" ? { value: payload.value } : {}) }) } })
    });
    const context = contextFor(conversations, conversationId, port);
    type Consequence = "delete" | "send_or_publish" | "move_money" | "modify_existing";
    const ask = (askId: string, kind: "confirm" | "choice", consequences: Consequence[]) => conversations.appendAutomationTurn({
      projectId: PROJECT, conversationId, text: "May I?", attachment: null,
      ask: {
        askId, kind, parks: false, timeoutMs: null, onTimeout: null, routes: null, consequences, missing: null, control: null, permissionRequest: null,
        options: kind === "choice" ? [{ id: "opt.go", label: "Go ahead", route: null }, { id: "opt.stop", label: "Stop", route: null }] : null
      }
    });
    const answer = (words: string, askId?: string) => executeAutomationStudioConversationCommand({ command: command("ask.answer"), context, arguments: { answer: words, ...(askId ? { askId } : {}) } });

    // A question whose yes changes nothing Core gates is answered from words.
    await ask("ask.change", "confirm", ["modify_existing"]);
    expect(await answer("Yes, go ahead.")).toMatchObject({ status: "done", summary: "Answered yes." });
    expect(calls).toEqual([{ endpoint: "answer-ask", payload: { projectId: PROJECT, askId: "ask.change", kind: "grant" } }]);
    expect((await conversations.getAsk({ projectId: PROJECT, askId: "ask.change" }))?.status).toBe("answered");

    // Moving money, deleting and sending or publishing ask every time
    // (`action-permissions/destructive.ts`), and a typed yes grants none of them.
    for (const [askId, consequence, said] of [["ask.delete", "delete", "delete or remove something"], ["ask.publish", "send_or_publish", "send or publish something"], ["ask.pay", "move_money", "spend, refund or move money"]] as const) {
      await ask(askId, "confirm", [consequence]);
      const refused = await answer("yes", askId);
      expect(refused.status, askId).toBe("failed");
      expect(refused.summary, askId).toContain("pressing the button");
      expect(refused.summary, askId).toContain(said);
      expect((await conversations.getAsk({ projectId: PROJECT, askId }))?.status, askId).toBe("pending");
    }
    // Nor does naming the option of a choice that deletes.
    await ask("ask.choose-delete", "choice", ["delete"]);
    expect((await answer("go ahead", "ask.choose-delete")).status).toBe("failed");
    expect(calls).toHaveLength(1);

    // A no is always safe to take in passing.
    expect(await answer("no", "ask.delete")).toMatchObject({ status: "done", summary: "Answered no." });
    expect(calls[1]).toEqual({ endpoint: "answer-ask", payload: { projectId: PROJECT, askId: "ask.delete", kind: "deny" } });

    const unclear = await answer("hmm, maybe later on", "ask.publish");
    expect(unclear.summary).toContain("could not tell whether that was a yes or a no");
  });

  it("with several questions waiting, settles only the one an answer names and refuses one that names none (A10)", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const { port, calls } = fakePort({
      "answer-ask": async (payload) => ({ ok: true, payload: { ask: await conversations.answerAsk({ projectId: PROJECT, askId: String(payload.askId), kind: payload.kind as "grant" | "deny" | "choice", ...(typeof payload.value === "string" ? { value: payload.value } : {}) }) } })
    });
    const context = contextFor(conversations, conversationId, port);
    const ask = (askId: string, kind: "confirm" | "choice", text: string, control: string | null = null) => conversations.appendAutomationTurn({
      projectId: PROJECT, conversationId, text, attachment: null,
      ask: {
        askId, kind, parks: true, timeoutMs: null, onTimeout: null, routes: null, consequences: ["modify_existing"], missing: null,
        control: control ? { name: control, kind: "button" } : null, permissionRequest: null,
        options: kind === "choice" ? [{ id: "opt.first", label: "The first", route: null }, { id: "opt.second", label: "The second", route: null }] : null
      }
    });
    const answer = (words: string, askId?: string) => executeAutomationStudioConversationCommand({ command: command("ask.answer"), context, arguments: { answer: words, ...(askId ? { askId } : {}) } });
    const status = async (askId: string) => (await conversations.getAsk({ projectId: PROJECT, askId }))?.status;

    // One question waiting: an answer naming none, or naming one this thread does not have, settles it, as before.
    await ask("ask.only", "confirm", "May I?");
    expect(await answer("yes, go ahead", "ask.elsewhere")).toMatchObject({ status: "done", summary: "Answered yes." });
    expect(calls).toEqual([{ endpoint: "answer-ask", payload: { projectId: PROJECT, askId: "ask.only", kind: "grant" } }]);

    // Two builders asking at once: an answer naming neither settles neither, and says which are waiting.
    // They are named in their own question words, never by id (t276); each question's own buttons answer it by id.
    await ask("ask.builder_one", "confirm", "Shall I keep the notes I made?", "Save the list");
    await ask("ask.builder-two", "choice", "Which of these should I open?");
    const refused = await answer("yes, go ahead");
    expect(refused.status).toBe("failed");
    expect(refused.summary).toBe("2 questions are waiting here, so I could not tell which one this answers: \"Shall I keep the notes I made?\", a yes-or-no question about Save the list; \"Which of these should I open?\", a choice between \"The first\", \"The second\". Answer the one you mean on the question itself. Nothing was changed.");
    expect(refused.error).toBe("more than one question is waiting in this conversation and the answer did not say which");
    const misnamed = await answer("yes, go ahead", "ask.elsewhere");
    expect(misnamed.status).toBe("failed");
    expect(misnamed.summary).toContain("That question is not in this conversation, and 2 questions are waiting here");
    // A host that cannot read turns names them by the answer each takes, still with no id.
    const blindHost: AutomationStudioConversationCommandContext["host"] = {
      appendAutomationTurn: (input) => conversations.appendAutomationTurn(input),
      pendingAsks: (input) => conversations.pendingAsks(input),
      getAsk: (input) => conversations.getAsk(input)
    };
    const blind = await executeAutomationStudioConversationCommand({ command: command("ask.answer"), context: { ...context, host: blindHost }, arguments: { answer: "yes" } });
    expect(blind.summary).toContain("so I could not tell which one this answers: a yes-or-no question about Save the list; a choice between \"The first\", \"The second\". Answer the one you mean on the question itself.");
    for (const said of [refused, misnamed, blind]) {
      for (const id of ["ask.builder_one", "ask.builder-two", "ask.elsewhere"]) expect(said.summary).not.toContain(id);
    }
    expect((await turnsOf(conversations, conversationId)).map((turn) => turn.text).join("\n")).not.toMatch(/ask\.(?:builder|elsewhere)/u);
    expect(calls).toHaveLength(1);
    expect([await status("ask.builder_one"), await status("ask.builder-two")]).toEqual(["pending", "pending"]);

    // Named, the older one is settled although a newer one is waiting.
    expect(await answer("yes, go ahead", "ask.builder_one")).toMatchObject({ status: "done", summary: "Answered yes." });
    expect(calls[1]).toEqual({ endpoint: "answer-ask", payload: { projectId: PROJECT, askId: "ask.builder_one", kind: "grant" } });
    expect(await status("ask.builder-two")).toBe("pending");

    // One left waiting: an answer naming none is that one's again.
    expect(await answer("the second")).toMatchObject({ status: "done", summary: "Chose \"The second\"." });
    expect(calls[2]).toEqual({ endpoint: "answer-ask", payload: { projectId: PROJECT, askId: "ask.builder-two", kind: "choice", value: "opt.second" } });
  });

  it("turns a command that throws into a failed result in the thread", async () => {
    const conversations = openConversations();
    const conversationId = await chat(conversations);
    const port = { call: async (): Promise<AutomationStudioConversationCommandCallResult> => { throw new Error("database is locked"); } };
    const execution = await executeAutomationStudioConversationCommand({ command: command("flow.describe"), context: contextFor(conversations, conversationId, port), arguments: { flowId: "flow.kettle", instruction: "x" } });
    expect(execution.status).toBe("failed");
    expect(execution.summary).toContain("database is locked");
    expect((await turnsOf(conversations, conversationId))[0]?.text).toContain("database is locked");
  });
});
