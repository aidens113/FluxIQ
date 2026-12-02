// A recording attached to the message that asks for a task becomes supporting evidence of its run (t770,
// t1114 I-5: `context.evidence.recordingIds`, which the FluxNode service links to the goal). The registry is
// faked at the port and the FluxNode service by a fake; what is pinned is that a recording the run would
// refuse is refused first, with nothing started, and that the recording never comes from a model's argument.

import { describe, expect, it } from "vitest";
import { automationStudioConversationBoundFluxNodes, automationStudioConversationFluxNodeCaller } from "../../fluxnodes/index.ts";
import { fakeEnvironments, fakeFluxNodes } from "../../fluxnodes/tests/fake-fluxnodes.ts";
import { AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE } from "../create-here.ts";
import type { AutomationStudioConversationCommandCallResult, AutomationStudioConversationCommandContext } from "../command.ts";

const PROJECT = "project.recording";
type Handler = (payload: Record<string, unknown>) => AutomationStudioConversationCommandCallResult;

function contextFor(handlers: Record<string, Handler>, extra: Partial<AutomationStudioConversationCommandContext> = {}) {
  const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
  const fluxNodes = fakeFluxNodes();
  const context: AutomationStudioConversationCommandContext = {
    port: {
      async call(endpoint, payload) {
        calls.push({ endpoint, payload });
        return handlers[endpoint]?.(payload) ?? { ok: false, error: `No fake for ${endpoint}.` };
      }
    },
    fluxNodes: automationStudioConversationBoundFluxNodes(fluxNodes, automationStudioConversationFluxNodeCaller({ userId: "user.person", sessionId: "session.person" }, false), fakeEnvironments()),
    // A thread the command never reads: with no person turn, the instruction is the argument's.
    host: { async appendAutomationTurn() { throw new Error("The thread is not used here."); }, async pendingAsks() { return []; }, async getAsk() { return null; } },
    projectId: PROJECT, conversationId: "conversation.1", sessionId: "session.person", paired: false, startLocation: "https://shop.example/kettles",
    ...extra
  };
  return { calls, fluxNodes, context };
}

const recording = (over: Record<string, unknown> = {}) => ({ ok: true, payload: { recording: { recordingId: "recording.1", description: "Search for a kettle and read its price.", endedAt: 10, metadata: { projectId: PROJECT }, ...over } } });
const REST: Record<string, Handler> = { "get-task-known-flow": () => ({ ok: true, payload: {} }) };

describe("flow.createHere with an attached recording", () => {
  it("checks a finished, described recording first and runs with it as evidence", async () => {
    const lane = contextFor({ ...REST, "get-recording": () => recording() }, { attachedRecordingId: "recording.1" });
    const outcome = await AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.run(lane.context, { instruction: "Find kettles" });
    expect(outcome.status).toBe("done");
    expect(lane.calls[0]).toEqual({ endpoint: "get-recording", payload: { projectId: PROJECT, recordingId: "recording.1" } });
    expect(lane.fluxNodes.started[0]?.request.context?.evidence).toEqual({ recordingIds: ["recording.1"] });
  });

  it("carries no evidence when nothing is attached", async () => {
    const lane = contextFor({ ...REST, "get-recording": () => recording() });
    await AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.run(lane.context, { instruction: "Find kettles" });
    expect(lane.calls.map((call) => call.endpoint)).not.toContain("get-recording");
    expect(lane.fluxNodes.started[0]?.request.context).not.toHaveProperty("evidence");
  });

  it("never takes the recording from a model-written argument", async () => {
    const lane = contextFor({ ...REST, "get-recording": () => recording() });
    await AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.run(lane.context, { instruction: "Find kettles", recordingId: "recording.9" });
    expect(lane.calls.map((call) => call.endpoint)).not.toContain("get-recording");
    expect(lane.fluxNodes.started[0]?.request.context).not.toHaveProperty("evidence");
    expect(AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.capability.arguments.map((argument) => argument.name)).not.toContain("recordingId");
  });

  it.each([
    ["unfinished", recording({ endedAt: undefined }), "is not finished"],
    ["undescribed", recording({ description: "  " }), "has no description"],
    ["from another project", recording({ metadata: { projectId: "project.other" } }), "could not be found in this project"],
    ["missing", { ok: false, error: "Recording not found." }, "could not be found in this project"]
  ])("refuses a recording that is %s without starting anything", async (_name, answer, words) => {
    const lane = contextFor({ ...REST, "get-recording": () => answer as AutomationStudioConversationCommandCallResult }, { attachedRecordingId: "recording.1" });
    const outcome = await AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.run(lane.context, { instruction: "Find kettles" });
    expect(outcome.status).toBe("failed");
    expect(outcome.summary).toContain("the recording you attached");
    expect(outcome.summary).toContain(words);
    expect(outcome.summary).toContain("Nothing was changed");
    expect(lane.calls.map((call) => call.endpoint)).toEqual(["get-recording"]);
    expect(lane.fluxNodes.started).toEqual([]);
  });
});
