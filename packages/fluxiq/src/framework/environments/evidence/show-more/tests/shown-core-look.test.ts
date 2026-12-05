// `core.show_more` answers the look a forward run ends with, which Core frames as its own look the model is shown (t1147).
//
// A forward run (`core.run_flow` running on from a step) ends by looking at where it left the client, with the tool's
// own opening input (`runtime/llm/node-tools/run/flow-part.ts`), under the run's own call id. The tool answered the view
// only to an opening call id, so it read that look as a model's call with no range and refused it
// `core.show_more.invalid`, and the model was told nothing of where the run had left it (found live by t1145). Core now
// says the look is its own in the call's frame (`look: "shown"`, `runtime/llm/harness-options/shown-core-look.ts`),
// never by the call's id or input, so the same call from the model is still refused: it has no tool to look.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { automationStudioHarnessOptionRegistry, runAsAutomationStudioShownCoreLook } from "../../../../../runtime/llm/harness-options/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { paymentScreen, receiptScreen } from "../../../tests/made-up-environment.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

function idOf(view: string, words: string): string {
  const id = /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${view}`);
  return id;
}

/** The kiosk's binding as Core's loop has it: every call goes through the registry binding, which writes the frame. */
function setup() {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const loop = automationStudioHarnessOptionRegistry({ binding: runtime, nodeIds: ["kiosk.tap", "kiosk.pay"] }).evidenceLoopBinding(SCOPE, { scope: { kind: "domain", domainId: "kiosk" }, allowSideEffectsWithoutPolicy: true });
  const call = async (callId: string, toolId: string, value: JsonObject) => (await loop.executeTool({ callId, toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const tap = (target: string) => call(`tap.${target}`, AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "kiosk.tap", parameters: { target }, consequences: [] });
  return { context, call, tap };
}

describe("the look a forward run ends with", () => {
  it("is answered with the view as it stands, and what it shows may be named", async () => {
    const { context, call, tap } = setup();
    context.client.sendView(paymentScreen());
    const opening = await call("initial.core.show_more", "core.show_more", {});
    await tap(idOf(String((opening.evidence as JsonObject).view), '"Send"'));
    context.client.sendView(receiptScreen());

    // As `flow-part.ts` takes it: the tool's opening input, under the run's own call id, inside Core's marker.
    const look = await runAsAutomationStudioShownCoreLook(() => call("run-flow.1.look", "core.show_more", {}));
    expect(look.resultCode).toBe("core.show_more.view");
    const view = String((look.evidence as JsonObject).view);
    expect(view).toContain('"Done"');
    // Presented, as the opening is: the model reads it, so an id on it may be named.
    await tap(idOf(view, '"Done"'));
    expect(context.client.commands.at(-1)).toMatchObject({ actionType: "kiosk.tap", target: { ref: "r-done" } });
  });

  it("is Core's alone: the same call outside Core's marker is the model's, and is refused", async () => {
    const { context, call } = setup();
    context.client.sendView(paymentScreen());
    await call("initial.core.show_more", "core.show_more", {});
    expect((await call("run-flow.1.look", "core.show_more", {})).evidence).toMatchObject({ ok: false, code: "core.show_more.invalid" });
  });
});
