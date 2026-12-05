// A written step meets Core's draft contract (`runtime/flow-authoring/draft/step.ts`, `written`):
// it carries `ranWith` and `replay`, so a forward run (`core.run_flow`) runs a draft made only of
// written steps, through the environment's own replay, and a binding stays a binding until the Flow runs.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_NODE_WRITTEN_CODE, automationStudioLlmRunFlowBinding, type AutomationStudioLlmEvidenceTool, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { lockers, lockerScreen } from "./parcel-lockers.ts";

const SCOPE = { projectId: "project.lockers", flowId: "flow.lockers" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });
const runNode: AutomationStudioLlmEvidenceTool = { toolId: "core.run_node", description: "Run a node.", inputSchema: { type: "object" }, effect: "mutate", perCallEffect: true };

async function setup() {
  const made = lockers();
  made.client.sendView(lockerScreen());
  const view = await made.look();
  return { ...made, id: (words: string) => made.idOf(view, words) };
}

/** The written answer's statement as a step of the draft, as the loop keeps it. */
function draftStep(position: number, answer: AutomationStudioLlmEvidenceToolExecutionResult): AutomationStudioFlowDraftStep {
  return { position, id: `d${position}`, iteration: position, toolId: "core.run_node", effectApplied: answer.effectApplied, disposition: "kept", ...answer.draft! } as AutomationStudioFlowDraftStep;
}

describe("a written step", () => {
  it("can be run again, and says nothing of what it did, since it did nothing", async () => {
    const { client, run, id } = await setup();
    const written = await run("press", { target: id('"Release"') }, { write: true, consequences: [] });
    expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect(written.draft).toMatchObject({ written: true, proposes: true, replay: {} });
    expect(Object.keys(written.draft!).sort()).toEqual(["actionId", "effect", "input", "proposes", "ranWith", "replay", "written"]);
    expect(client.commands).toEqual([]);
  });

  it("keeps a value the Flow is given as the binding it was written with, never a value", async () => {
    const { run, id } = await setup();
    const written = await run("enter", { target: id('"Code"'), text: { $input: "code" } }, { write: true });
    expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect((written.draft!.ranWith as JsonObject).parameters).toMatchObject({ text: { $input: "code" } });
    expect((written.draft!.input as JsonObject).parameters).toMatchObject({ text: { $input: "code" } });
  });

  it("is run by a forward run of a draft that holds only written steps, through the environment's replay", async () => {
    const { client, runtime, run, id } = await setup();
    const written = await run("press", { target: id('"Release"') }, { write: true, consequences: [] });
    const steps = [draftStep(1, written)];
    const binding = automationStudioLlmRunFlowBinding({
      tools: [runNode],
      executeTool: async (input) => (await runtime.executeTool({ ...SCOPE, permission: permitted, ...input })) as AutomationStudioLlmEvidenceToolExecutionResult,
      steps,
      enabled: true
    });
    const ran = await binding.executeTool({ callId: "forward", toolId: "core.run_flow", value: { from: 1 } });
    expect(ran).toMatchObject({ resultCode: "core.run_flow.ran", evidence: { ok: true, passed: true, from: 1, to: 1 } });
    expect(client.commands).toHaveLength(1);
    expect(client.commands[0]).toMatchObject({ actionType: "lockers.press", target: { ref: "r-release" } });
  });
});
