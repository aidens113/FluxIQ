// @fluxiq-test-group real-sql
// A chat turn as a FluxNode run, with its model calls counted (t1114 phase C, item 1), on the real service with a
// scripted model and the lending library (`../../library-lane.ts`). The request is the one the chat makes of a person's
// turn (`runtime/conversations/fluxnodes/start-run.ts`), started through the chat's own port over the FluxNode
// service, so every hop from the turn to the attempt is the real one; only the model and the site are scripted.
//
// - The first turn explores with the model, and the offline engine's stage after the draft is reached: the library's
//   domain gives the engine no way to read a recording, so it says so plainly on the run's own event stream, in order
//   after the run's steps, and the run carries on to its result.
// - The same words again replay the saved Flow with no decision: the first whole run of it is judged once (a chat turn
//   has no check of its own), and a replay after that stands on that record with zero model calls. The engine is
//   skipped on both (it says nothing).
// - A saved Flow that breaks is repaired with the model, and the engine's stage is reached again on that route.
//
// A lending library is none of the Lab's realistic scenarios.
import type { FluxNodeRunEvent, FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioConversationStartRun, type AutomationStudioConversationCommandFluxNodes } from "../../../../../../../runtime/conversations/fluxnodes/index.ts";
import { LOOK_TOOL, complete, toolCall } from "../../../../answer-first/tests/fake-library.ts";
import type { FluxNodeCaller } from "../../../index.ts";
import { findLoans, fluxNodeLane, person, type FluxNodeLane } from "../../library-lane.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const WORDS = "List my loans whose title has Atlas in it.";
const START = "library://account";
/** What the chat's reading declares of the data, as a real reading declares it with the decision. */
const PROCESSING = { process: { columns: ["title", "due"] } };
/** The engine's plain note on a domain with no half of the state engine (`answer-first/offline-engine/check.ts`). */
const NO_STATE_HALF = "This Flow's domain gives the offline engine no way to read its recordings, so the Flow was not checked against them.";
const NO_SEARCH = { status: "failed" as const, route: "failed" as const, message: "No search box here", failure: { category: "target_not_found" as const, code: "library.no_search", retryable: false } };

/** The chat's port over the lane's FluxNode service, bound to the person a turn runs for (`runtime/conversations/fluxnodes/port.ts`). */
function chatPort(lane: FluxNodeLane, caller: FluxNodeCaller): AutomationStudioConversationCommandFluxNodes {
  return {
    start: async (request) => await lane.fluxNodes.start(caller, request),
    get: async (runId) => await lane.fluxNodes.get(caller, runId),
    runtimeOf: async () => "library"
  };
}

/** One chat turn: the run its words make, started through the chat's port, read to its end, with every model call it made by kind. */
async function turn(lane: FluxNodeLane, projectId: string, key: string, script: Parameters<FluxNodeLane["arm"]>[0] = {}) {
  const armed = lane.arm(script);
  const started = await automationStudioConversationStartRun(chatPort(lane, ANA), { projectId, runtime: "library", taskProcessing: PROCESSING }, { words: WORDS, startLocation: START }, key);
  if (!("run" in started)) throw new Error(`the turn did not start a run: ${started.problem}`);
  const stream = await lane.fluxNodes.events(ANA, started.run.runId, 0, new AbortController().signal);
  if (!stream.ok) throw new Error(JSON.stringify(stream.refusal));
  const events: FluxNodeRunEvent[] = [];
  for await (const event of stream.value) events.push(event);
  const state = await lane.fluxNodes.get(ANA, started.run.runId);
  if (!state.ok || !state.value.result) throw new Error("the run has no result after its ended event");
  const asked = armed.asked();
  return {
    name: started.run.name, events, result: state.value.result as FluxNodeRunResult,
    calls: { all: asked.length, decisions: armed.decisions().length, judge: armed.judgeCalls().length, reading: asked.filter((request) => request.metadata?.source === "instructionAuthority").length },
    offline: events.filter((event) => event.type === "offline")
  };
}

describe("a chat turn as a FluxNode run", () => {
  it("explores with the model, reaches the offline engine after the draft, then replays the saved Flow with zero model calls", async () => {
    const lane = await fluxNodeLane(cleanups);
    const project = await lane.service.createProject({ name: "Ana's work", domainId: "library" });

    // Exploration: one find and the completion, judged once.
    const explored = await turn(lane, project.id, "chat.turn.1", { script: [findLoans("Atlas"), complete("Found the loans.")] });
    expect(explored.name).toMatch(/^chat\.[0-9a-f]{40}$/u);
    expect(explored.result).toMatchObject({ status: "achieved", path: "explored", verdict: { label: "confirmed", by: "judge" } });
    expect(JSON.stringify(explored.result.outputs)).toContain("Atlas of Rivers");
    // Measured: two decisions and one judge call; nothing else asked a model.
    expect(explored.calls).toEqual({ all: 3, decisions: 2, judge: 1, reading: 0 });
    expect(explored.result.cost.calls).toBe(3);
    // The engine's stage after the draft ran, and said why it did not check the Flow, on the run's own stream, once,
    // after the run's steps and before it ended; the run carried on to its result.
    expect(explored.offline).toEqual([expect.objectContaining({ type: "offline", phase: "ended", scope: "after_draft", note: NO_STATE_HALF })]);
    const types = explored.events.map((event) => event.type);
    const lastCall = Math.max(...explored.events.map((event, at) => (event.type === "step" && event.stepId.startsWith("core.") ? at : -1)));
    expect(lastCall).toBeGreaterThan(0);
    expect(lastCall).toBeLessThan(types.indexOf("offline"));
    expect(types.indexOf("offline")).toBeLessThan(types.indexOf("ended"));
    expect(explored.events.map((event) => event.seq)).toEqual([...explored.events.map((event) => event.seq)].sort((a, b) => a - b));
    expect(explored.result.offline).toMatchObject({ ran: false, note: NO_STATE_HALF, settings: { recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } } });

    // The same words again: the saved Flow replays with no decision. A chat turn has no check of its own, so its first
    // whole run of the saved Flow is judged once (a finished Flow needs one judged whole run as it stands); the engine is skipped.
    const findsBefore = lane.engineFinds.length;
    const judged = await turn(lane, project.id, "chat.turn.2");
    expect(judged.name).toBe(explored.name);
    expect(judged.result).toMatchObject({ status: "achieved", path: "replayed", flowId: explored.result.flowId, verdict: { label: "confirmed", by: "judge" }, cost: { calls: 1 } });
    expect(judged.calls).toEqual({ all: 1, decisions: 0, judge: 1, reading: 0 });
    expect(judged.offline).toEqual([]);
    expect(lane.engineFinds.length).toBe(findsBefore + 1);

    // And again: the replay ran exactly as its judged whole run, so it stands on that record with zero model calls.
    const replayed = await turn(lane, project.id, "chat.turn.3");
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", flowId: explored.result.flowId, cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(replayed.calls).toEqual({ all: 0, decisions: 0, judge: 0, reading: 0 });
    expect(replayed.offline).toEqual([]);
    expect(replayed.result.offline).toMatchObject({ ran: false });
    expect(lane.engineFinds.length).toBe(findsBefore + 2);
    expect(JSON.stringify(replayed.result.outputs)).toContain("Atlas of Rivers");
  });

  it("repairs a saved Flow that broke with the model, and reaches the offline engine's stage on the repair route too", async () => {
    const lane = await fluxNodeLane(cleanups);
    const project = await lane.service.createProject({ name: "Ana's work", domainId: "library" });
    await turn(lane, project.id, "chat.turn.1", { script: [findLoans("Atlas"), complete("Found the loans.")] });

    // The saved Flow's find fails at the engine's door; the repair finds by hand.
    lane.engine.over = () => NO_SEARCH;
    const repaired = await turn(lane, project.id, "chat.turn.2", { script: [findLoans("Atlas", "find.repair"), complete("Found the loans again.")] });
    lane.engine.over = undefined;
    expect(repaired.result).toMatchObject({ status: "achieved", path: "repaired", verdict: { label: "confirmed", by: "judge" } });
    // Measured: the repair's two decisions and one judge call.
    expect(repaired.calls).toEqual({ all: 3, decisions: 2, judge: 1, reading: 0 });
    expect(repaired.offline).toEqual([expect.objectContaining({ type: "offline", phase: "ended", scope: "after_draft", note: NO_STATE_HALF })]);
  });

  it("persists a user-visible turn immediately in conversations when a chat run pauses for person_needed and resumes on Continue", async () => {
    const blocked = { blocked: true };
    const lane = await fluxNodeLane(cleanups, {
      personWaitMs: 60_000,
      fault: (call) => (call.toolId === "library.look" && blocked.blocked
        ? { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "needs_person" }, effectApplied: false, personNeeded: true, draft: { actionId: call.toolId, input: {}, effect: "observe", proposes: false } }
        : undefined)
    });
    const project = await lane.service.createProject({ name: "Ana's chat", domainId: "library" });
    const thread = await lane.service.conversations.openConversation({ projectId: project.id, subject: { kind: "project", id: project.id }, title: "Check" });
    lane.arm({ script: [toolCall("look.1", LOOK_TOOL, {}), findLoans("Atlas"), complete("Found the loans.")] });

    const started = await automationStudioConversationStartRun(chatPort(lane, ANA), { projectId: project.id, conversationId: thread.conversationId, runtime: "library", taskProcessing: PROCESSING }, { words: WORDS, startLocation: START }, "chat.turn.person.1");
    if (!("run" in started)) throw new Error(started.problem);

    let askId = "";
    await vi.waitFor(async () => {
      const read = await lane.service.conversations.getConversation({ projectId: project.id, conversationId: thread.conversationId });
      const askTurn = read?.turns.find((each) => each.author === "automation" && each.ask !== null);
      expect(askTurn?.text).toContain("complete the check");
      expect(askTurn?.ask).toMatchObject({ kind: "choice", status: "pending", control: { kind: "person_check" } });
      askId = askTurn!.ask!.askId;
    }, { timeout: 10_000, interval: 25 });

    blocked.blocked = false;
    await lane.service.conversations.answerAsk({ projectId: project.id, askId, kind: "choice", value: "person_done", actorId: "user.ana" });

    await vi.waitFor(async () => {
      const state = await lane.fluxNodes.get(ANA, started.run.runId);
      expect(state.ok && state.value.result?.status).toBe("achieved");
    }, { timeout: 15_000, interval: 25 });
  });
});
