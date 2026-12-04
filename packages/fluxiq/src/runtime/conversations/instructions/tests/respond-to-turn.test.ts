// @fluxiq-test-group real-sql
// A person's turn read as an instruction and answered in a real thread, with a
// scripted model. What is pinned: the person's turn is stored before anything
// can fail, every message gets an answer in the thread, a delete waits on a
// confirmation carrying exactly what it would run, and ordinary work does not.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioProjectDatabasePool } from "../../../../framework/persistence/automation/index.ts";
import { parseAutomationStudioPanelCapabilities } from "../../../../framework/automation-service/panel-capabilities/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE } from "../../commands/index.ts";
import { AutomationStudioConversations } from "../../conversations.ts";
import { AUTOMATION_STUDIO_PANEL_CAPABILITY_ATTACHMENT, type AutomationStudioConversationModel } from "../index.ts";

// Its own directory per case: a fixed path under the working directory was
// shared by every run of this file in the checkout, so two runs at once
// deleted and overwrote each other's data.
let rootDir = "";
const PROJECT = "project.home";
const FLOWS = [{ flowId: "flow.kettle-1", name: "Kettle price checker" }, { flowId: "flow.toaster-2", name: "Toaster stock watch" }];
const CAPABILITIES = parseAutomationStudioPanelCapabilities([
  {
    id: "run.execute",
    title: "Run a Flow",
    summary: "Run the Flow now.",
    phrases: ["run the flow"],
    consequences: ["create_new"],
    arguments: [{ name: "projectId", required: true }, { name: "flowId", required: true }]
  },
  {
    id: "flow.delete",
    title: "Delete a Flow",
    summary: "Remove the Flow.",
    phrases: ["delete the flow"],
    consequences: ["delete"],
    arguments: [{ name: "projectId", required: true }, { name: "flowId", required: true }, { name: "authorizationPin", required: true }]
  }
]);
const QUICK = { attemptTimeoutMs: 1_000, deadlineMs: 2_000, backoffMs: 1 };

let pool: AutomationStudioProjectDatabasePool | undefined;

function scripted(...answers: unknown[]): AutomationStudioConversationModel {
  return {
    name: "scripted",
    decide: async () => {
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    }
  };
}

async function thread(model: AutomationStudioConversationModel | null, setting: { onScreen?: { pageUrl?: string }; capabilities?: typeof CAPABILITIES } = {}) {
  pool = new AutomationStudioProjectDatabasePool({ rootDir });
  const conversations = new AutomationStudioConversations(pool).bindModel(model);
  const opened = await conversations.openConversation({ projectId: PROJECT, subject: { kind: "project", id: PROJECT }, title: null });
  const say = (text: string) => conversations.respondToPersonTurn({
    projectId: PROJECT,
    conversationId: opened.conversationId,
    text,
    actorId: "user.aiden",
    capabilities: setting.capabilities ?? CAPABILITIES,
    flows: FLOWS,
    onScreen: setting.onScreen ?? {},
    limits: QUICK
  });
  const turns = async () => (await conversations.getConversation({ projectId: PROJECT, conversationId: opened.conversationId }))?.turns ?? [];
  const record = (text: string) => conversations.appendTurn({ projectId: PROJECT, conversationId: opened.conversationId, text, attachment: { kind: "panel-capability-result", ref: "run.execute" } });
  /** Each turn's author and the decision Core recorded on it, read from the store itself: no client read carries it. */
  const decisions = async () => {
    const lease = await pool!.acquire(PROJECT);
    try {
      return await lease.database.all<{ author: string; decision: string | null }>("select author, decision_kind as decision from conversation_turns where conversation_id = ? order by ordinal", [opened.conversationId]);
    } finally {
      await lease.release();
    }
  };
  return { say, turns, record, decisions };
}

describe("a person's turn, answered in the thread", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "automation-studio-conversation-instructions-test-"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (pool) {
      await pool.closeAll();
      pool = undefined;
    }
    await rm(rootDir, { recursive: true, force: true });
  });

  it("runs ordinary work straight away and says what it is doing", async () => {
    const { say, turns } = await thread(scripted('{"do": "run.execute", "with": {"flow": "kettle"}}'));
    const answer = await say("run my kettle flow");

    expect(answer.problem).toBeNull();
    expect(answer.response).toMatchObject({ runNow: true, askId: null, decision: { kind: "invoke", invocation: { capabilityId: "run.execute", arguments: { flowId: "flow.kettle-1" } } } });
    const [person, automation] = await turns();
    expect(person).toMatchObject({ author: "person", text: "run my kettle flow", actorId: "user.aiden" });
    expect(automation?.author).toBe("automation");
    // Said for the person, in plain words: what will happen and that the result follows here, never the command's title.
    expect(automation?.text).toContain('Running "Kettle price checker" now.');
    expect(automation?.text).not.toContain('Doing "');
    expect(automation?.text).not.toContain("Run a Flow");
    expect(automation?.text).toContain("I read flow as flowId.");
    expect(automation?.ask).toBeNull();
  });

  // UI D9, live run `run-musp8nz1-dbd3905a`: the first reply read `Doing "Create an automation here".`
  // and the summary then named the full Lab address.
  it("says what a build will do, where, without the command's title or the page's address", async () => {
    // In any mode the task is a FluxNode run (t1114), and its first reply promises the result.
    vi.stubEnv("FLUXIQ_AUTHORING_MODE", "project");
    // Core's own descriptor, as the append-turn handler puts it in place of the client's (`commands/vocabulary.ts`).
    const capabilities = [AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.capability];
    const { say, turns } = await thread(scripted('{"do": "flow.createHere", "with": {"instruction": "Find towels under 10 dollars."}}'), { capabilities, onScreen: { pageUrl: "http://127.0.0.1:4100/scenarios/towels" } });
    const answer = await say("make me an automation that finds cheap towels");

    expect(answer.response).toMatchObject({ runNow: true, decision: { kind: "invoke", invocation: { capabilityId: "flow.createHere" } } });
    const text = (await turns())[1]?.text ?? "";
    expect(text).toContain("I'll do this on");
    expect(text).toContain("the page you had open");
    expect(text).not.toContain("Create an automation here");
    expect(text).not.toMatch(/127\.0\.0\.1|https?:\/\//u);
  });

  it("names a public site by its name in a build's first reply", async () => {
    const capabilities = [AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.capability];
    const { say, turns } = await thread(scripted('{"do": "flow.createHere", "with": {"instruction": "Find towels."}}'), { capabilities, onScreen: { pageUrl: "https://www.towels.example.com/catalog?session=abc" } });
    await say("automate this");
    const text = (await turns())[1]?.text ?? "";
    expect(text).toContain("towels.example.com");
    expect(text).not.toMatch(/www\.|https?:\/\/|session=/u);
  });

  it("says plainly what it is on for a capability the client runs itself", async () => {
    const capabilities = parseAutomationStudioPanelCapabilities([{ id: "flow.open", title: "Open a Flow", summary: "Open the Flow.", arguments: [{ name: "flowId", required: true }] }]);
    const { say, turns } = await thread(scripted('{"do": "flow.open", "with": {"flowId": "flow.kettle-1"}}'), { capabilities });
    await say("open the kettle one");
    const text = (await turns())[1]?.text ?? "";
    expect(text).toContain('On it: Open a Flow for the Flow "Kettle price checker".');
    expect(text).not.toContain('Doing "');
  });

  it("asks in the thread before a delete, carrying exactly what it would run", async () => {
    const { say, turns } = await thread(scripted('{"do": "flow.delete", "with": {"flowId": "toaster"}}'));
    const answer = await say("get rid of the toaster flow");

    expect(answer.response).toMatchObject({ runNow: false, decision: { kind: "invoke", invocation: { asksFirst: true } } });
    const confirmation = (await turns())[1];
    expect(confirmation?.ask).toMatchObject({ askId: answer.response?.askId, kind: "confirm", status: "pending", parks: false, consequences: ["delete"], control: { name: "Delete a Flow", kind: "panel action" } });
    expect(confirmation?.text).toContain("delete or remove something");
    // True on every client: the extension answers with a press on the question, and nothing here may promise a PIN (plan, D13).
    expect(confirmation?.text).toContain("confirm it here, or cancel");
    expect(confirmation?.text).not.toMatch(/PIN/u);
    expect(confirmation?.attachment?.kind).toBe(AUTOMATION_STUDIO_PANEL_CAPABILITY_ATTACHMENT);
    // Identifier-shaped, so the panel's contract parser keeps the turn, and it decodes to exactly what would run.
    expect(confirmation?.attachment?.ref).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(JSON.parse(Buffer.from(confirmation?.attachment?.ref ?? "", "base64url").toString("utf8"))).toEqual({ capabilityId: "flow.delete", arguments: { flowId: "flow.toaster-2" } });
  });

  it("records on each answer which decision wrote it, and keeps that off what a client reads", async () => {
    // t728 F3: what a person said before a plain answer is not part of their next request, and what they said before Core's question back is (`../../person-words.ts`).
    const { say, turns, decisions } = await thread(scripted(
      '{"intent": "conversation", "reply": "I can run and delete Flows here. Want me to run one?"}',
      '{"ask": "Tell me which Flow you mean"}',
      '{"do": "run.execute", "with": {"flowId": "flow.kettle-1"}}',
      '{"do": "flow.delete", "with": {"flowId": "toaster"}}'
    ));
    for (const text of ["what can you do", "run one", "the kettle one", "now delete the toaster flow"]) await say(text);

    expect(await decisions()).toEqual([
      { author: "person", decision: null }, { author: "automation", decision: "reply" },
      { author: "person", decision: null }, { author: "automation", decision: "clarify" },
      { author: "person", decision: null }, { author: "automation", decision: "invoke" },
      { author: "person", decision: null }, { author: "automation", decision: "invoke" }
    ]);
    // The read the API, the panel and the extension get carries no such field.
    expect((await turns()).filter((turn) => "decision" in turn)).toEqual([]);
  });

  it("answers in plain English when the model fails, and keeps the person's message", async () => {
    const failure = Object.assign(new Error("socket hang up"), { code: "llm.provider_network_error", retryable: true });
    const { say, turns } = await thread({ name: "unreachable", decide: async () => { throw failure; } });
    const answer = await say("good morning");

    // Tried again, with a widening wait, until the turn's deadline: no count of attempts (t1131).
    expect(answer.response).toMatchObject({ source: "closest_match", runNow: false, decision: { kind: "reply" } });
    expect(answer.response?.attempts).toBeGreaterThan(2);
    const [person, automation] = await turns();
    expect(person?.text).toBe("good morning");
    expect(automation?.text).toContain("I read your message without the model, because the model could not be reached.");
    expect(automation?.text).not.toContain("socket hang up");
  });

  it("still operates the panel with no model connected", async () => {
    const { say, turns } = await thread(null);
    const answer = await say("run the flow called kettle");
    expect(answer.response).toMatchObject({ runNow: true, decision: { kind: "invoke", invocation: { capabilityId: "run.execute", arguments: { flowId: "flow.kettle-1" } } } });
    expect((await turns())[1]?.text).toContain("because no model is connected to the conversation yet");
  });

  it("gives the model the thread so far, with what the panel did marked as the panel", async () => {
    let seen: unknown;
    const model: AutomationStudioConversationModel = {
      name: "recording",
      decide: async (request) => {
        seen = request.transcript;
        return '{"intent": "conversation", "reply": "ok"}';
      }
    };
    const { say, record } = await thread(model);
    await say("hello");
    await record("Started the run.");
    await say("and again");
    expect(seen).toEqual([{ author: "person", text: "hello" }, { author: "automation", text: "ok" }, { author: "panel", text: "Started the run." }]);
  });

  it("hands what reading the turn cost to the command, never to the client", async () => {
    const pricing: AutomationStudioConversationModel = {
      name: "pricing",
      decide: async (_request, execution) => {
        execution.paid?.(0.0003);
        return '{"do": "run.execute", "with": {"flow": "kettle"}}';
      }
    };
    const { say } = await thread(pricing);
    const answer = await say("run my kettle flow");
    expect(answer.interpretationCostUsd).toBe(0.0003);
    expect(answer.response).toMatchObject({ runNow: true });
    expect(answer.response).not.toHaveProperty("costUsd");

    await pool?.closeAll();
    const unpriced = await (await thread(scripted('{"do": "run.execute", "with": {"flow": "kettle"}}'))).say("run my kettle flow");
    expect(unpriced).not.toHaveProperty("interpretationCostUsd");
  });
});
