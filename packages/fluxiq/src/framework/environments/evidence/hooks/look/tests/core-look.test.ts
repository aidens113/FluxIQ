// The look Core takes itself, for the before and after a judge is shown: it
// answers with the newest view and moves nothing the model may name.

import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../../runtime/action-permission-requests/index.ts";
import { automationStudioHarnessOptionRegistry, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../../runtime/llm/index.ts";
import { automationStudioEndViewLook } from "../../../../../automation-service/service/end-view/index.ts";
import { kioskContext } from "../../../../tests/kiosk-context.ts";
import { kioskNode, paymentScreen, receiptScreen } from "../../../../tests/made-up-environment.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../../index.ts";
import { environmentPassiveViewText } from "../../../../views/index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

/** The kiosk's binding as Core's loop has it, and the look a judge's evidence is read with. */
function setup() {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const loop = automationStudioHarnessOptionRegistry({ binding: runtime, nodeIds: ["kiosk.tap", "kiosk.pay"] }).evidenceLoopBinding(SCOPE, { scope: { kind: "domain", domainId: "kiosk" }, allowSideEffectsWithoutPolicy: true });
  const call = async (toolId: string, value: JsonObject, callId: string) => (await loop.executeTool({ callId, toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const look = automationStudioEndViewLook({ tools: loop.tools, viewKeys: loop.observedStateKeys })!;
  return {
    context,
    call,
    open: async () => String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view),
    look: async (): Promise<string | undefined> => {
      const seen = await look({ callId: "core.attempt_look.1", executeTool: ({ callId, toolId, value }) => call(toolId, value, callId) });
      return (seen?.view as JsonObject | undefined)?.view as string | undefined;
    }
  };
}

const withoutIds = (view: string): string => view.replace(/^( *)\[n[a-z2-7]+\] ?/gmu, "$1");

describe("Core's own look at an environment", () => {
  it("answers with the view as it stands, and is nothing when no client shows one", async () => {
    const { context, look } = setup();
    expect(await look()).toBeUndefined();
    context.client.sendView(paymentScreen());
    expect(await look()).toContain('button "Pay" · tap, pay');
    context.client.sendView(receiptScreen());
    expect(await look()).toBe('heading "Receipt"\nbutton "Done" · tap');
  });

  it("reads as the view the model reads, with no id, ref or value it is never shown", async () => {
    const { context, look, open } = setup();
    context.client.sendView(paymentScreen());
    const seen = await look();
    expect(seen).toBe(withoutIds(await open()));
    expect(seen).not.toMatch(/\[n|r-pay|handle|4321/u);
  });

  it("leaves what the model may name as it was shown: a control that changed since is still refused, and one it never read is never given an id", async () => {
    const { context, call, look, open } = setup();
    context.client.sendView(paymentScreen());
    const pay = /\[(n[a-z2-7]+)\] button "Pay"/u.exec(await open())![1]!;
    const changed = paymentScreen();
    changed.nodes[3]!.children![0]!.attributes.text = "Pay now";
    context.client.sendView(changed);
    expect(await look()).toContain('button "Pay now"');
    const tapped = await call("core.run_node", { node: "kiosk.tap", parameters: { target: pay }, consequences: [] }, "call.1");
    expect(["environment.node.changed", "environment.node.gone"]).toContain(tapped.resultCode);
    expect(context.client.commands).toEqual([]);
  });

  it("is Core's alone: a model's call of core.show_more with no range is refused", async () => {
    const { context, call } = setup();
    context.client.sendView(paymentScreen());
    expect((await call("core.show_more", {}, "core.attempt_look.1")).resultCode).toBe("core.show_more.invalid");
  });
});

describe("a view read without ids", () => {
  it("says of a collapsed run how much of it is shown, and nothing to call", () => {
    const view: EnvironmentView = { settled: false, context: { title: "Tickets" }, nodes: Array.from({ length: 3_000 }, (_, index) => kioskNode(`r-${index}`, { role: "row", text: `Ticket number ${index}` }, ["tap"])) };
    const lines = environmentPassiveViewText(view, kioskContext().environment.attributes).split("\n");
    expect(lines.slice(0, 3)).toEqual(["The environment is still changing; this view may be out of date.", "title: Tickets", 'row "Ticket number 0" · tap']);
    expect(lines.at(-1)).toMatch(/^\d+ of 3000 similar entries shown\.$/u);
    expect(lines.join("\n")).not.toMatch(/show_more|\[/u);
  });
});
