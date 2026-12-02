// The look after a person presses Continue is Core's own move (t1125): a domain that refuses a look the model asks
// for must still answer it, and the model's own call stays the model's.
import { expect, it } from "vitest";
import { automationStudioPersonNeededToolCalls } from "../index.ts";
import { automationStudioCoreMoveRunning } from "../../llm/harness-options/index.ts";

it("takes the look after Continue as Core's move and leaves the model's call unmarked", async () => {
  const moved: Array<[string, boolean]> = [];
  const parking = automationStudioPersonNeededToolCalls({
    stage: "authoring", subject: "attempt", newAskId: () => "ask.one",
    tools: [{ toolId: "site.look", effect: "observe", description: "Look", inputSchema: { type: "object" }, initialObservation: { input: {} } }],
    ask: { port: { open: () => {}, awaitAnswer: async (ask) => ({ askId: ask.askId, answeredAt: 1, kind: "choice", value: "person_done", actorId: "person" }) } },
    executeTool: async (call) => {
      await Promise.resolve();
      moved.push([call.toolId, automationStudioCoreMoveRunning()]);
      return call.toolId === "site.look"
        ? { kind: "llm_evidence_tool_execution", evidence: { page: "After" }, effectApplied: false }
        : { kind: "llm_evidence_tool_execution", evidence: { page: "Check" }, effectApplied: true, personNeeded: true };
    }
  });
  await parking.executeTool({ callId: "press", toolId: "site.press", value: {} });
  expect(moved).toEqual([["site.press", false], ["site.look", true]]);
  expect(automationStudioCoreMoveRunning()).toBe(false);
});
