// The kiosk's evidence runtime over a fake client: its actions offered as
// library nodes through Core's core.run_node, every refusal made before the
// client hears of a call, the framework writing the call as a Flow step, and
// Core's written-step and replay calls on the same path.

import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../runtime/flow-authoring/draft/index.ts";
import {
  AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
  AUTOMATION_STUDIO_NODE_WRITTEN_CODE,
  automationStudioFlowBootstrapDraftNodeStep,
  automationStudioHarnessOptionRegistry,
  type AutomationStudioLlmEvidenceToolExecutionResult
} from "../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const RUN_NODE = AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID;
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });
const SEND_RECORD = { attributes: { role: "button", text: "Send", handle: "send", path: "screen/actions/send", area: { x: 100, y: 400, width: 80, height: 30 } } };

function setup() {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, permission = permitted, callId = "call.1") =>
    (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission })) as AutomationStudioLlmEvidenceToolExecutionResult;
  /** The model's `core.run_node` call of one of the kiosk's nodes. */
  const run = (node: string, parameters: JsonObject, permission = permitted, extra: JsonObject = {}) => call(RUN_NODE, { node, parameters, consequences: [], ...extra }, permission);
  const open = () => call("core.show_more", {}, permitted, "initial.core.show_more");
  return { context, runtime, call, run, open };
}

/** The id the opening view gave the line holding `words`. */
function idOf(view: string, words: string): string {
  const line = view.split("\n").find((entry) => entry.includes(words));
  const id = /\[(n[a-z0-9]+)\]/u.exec(line ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${view}`);
  return id;
}

/** The draft step Core's loop appends for a `core.run_node` call, from the call's own statement. */
function draftStepOf(result: AutomationStudioLlmEvidenceToolExecutionResult): AutomationStudioFlowDraftStep {
  const draft = result.draft!;
  return { position: 1, iteration: 1, toolId: RUN_NODE, actionId: draft.actionId!, input: draft.input!, ranWith: draft.ranWith!, effect: draft.effect!, disposition: "kept" };
}

describe("the environment's evidence runtime", () => {
  it("offers its actions as library nodes for core.run_node, core.show_more as the opening view, and no tool per action", () => {
    const { runtime } = setup();
    expect(runtime.tools.map((tool) => tool.toolId)).toEqual(["core.show_more"]);
    expect(runtime.tools.filter((tool) => tool.initialObservation).map((tool) => tool.toolId)).toEqual(["core.show_more"]);
    expect(runtime.runsNodes).toEqual({ runnable: ["kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"] });
    expect(runtime.observedStateKeys).toEqual(["view"]);
    expect(runtime.systemInstructions?.text).toContain("Tap a control by its id");
    expect(runtime.systemInstructions?.text).toContain("run one with core.run_node");
  });

  it("is offered to the model as Core's own core.run_node over exactly its actions", () => {
    const { runtime } = setup();
    const registry = automationStudioHarnessOptionRegistry({ binding: runtime, nodeIds: ["builtin.control.for-each", "kiosk.tap", "kiosk.type", "kiosk.pay", "kiosk.read"] });
    // Unresolved, so the mutating option is listed whatever a run's policy would later allow.
    expect(registry.get("kiosk.tap")).toBeUndefined();
    expect(registry.get("core.show_more")).toBeDefined();
    const runNode = registry.get(RUN_NODE)!;
    expect(runNode.availability).toEqual({ kind: "domain", domainId: "kiosk" });
    expect((runNode.inputSchema.properties as JsonObject).node).toMatchObject({ enum: ["kiosk.pay", "kiosk.read", "kiosk.tap", "kiosk.type"] });
    expect(runNode.initialObservation).toBeUndefined();
  });

  it("renders the view with Core-minted ids and shows no ref or secret", async () => {
    const { context, open } = setup();
    context.client.sendView(paymentScreen());
    const view = String(((await open()).evidence as JsonObject).view);
    expect(view).toMatch(/\[n[a-z0-9]{4,}\] button "Pay" · tap, pay/u);
    expect(view).toMatch(/\[n[a-z0-9]{4,}\] field "Amount" value="12\.50" · type, tap/u);
    expect(view).not.toContain("r-pay");
    expect(view).not.toContain("4321");
    expect(view).not.toContain("handle");
  });

  it("dispatches a shown id as the client's ref, and the framework writes the call as a Flow step holding the target's identity", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const send = idOf(String(((await open()).evidence as JsonObject).view), '"Send"');
    const result = await run("kiosk.tap", { target: send });
    expect(context.client.commands).toEqual([{ actionType: "kiosk.tap", lasting: true, parameters: { target: "r-send" }, target: { ref: "r-send" } }]);
    expect(result.effectApplied).toBe(true);
    expect(result.draft).toMatchObject({ actionId: "kiosk.tap", effect: "mutate", proposes: true });
    expect(result.draft?.ranWith).toEqual({ node: "kiosk.tap", parameters: { target: SEND_RECORD }, consequences: ["send_or_publish"] });
    expect(result.draft?.input).toEqual({ node: "kiosk.tap", parameters: { target: send }, consequences: ["send_or_publish"] });
    expect(JSON.stringify(result.draft?.ranWith)).not.toContain(send);
    expect(JSON.stringify(result.draft?.ranWith)).not.toContain("r-send");
    expect(automationStudioFlowBootstrapDraftNodeStep(draftStepOf(result))).toEqual({
      description: "kiosk.tap",
      node: "kiosk.tap",
      entries: [{ key: "target", value: JSON.stringify(SEND_RECORD) }, { key: "consequences", value: "send_or_publish" }]
    });
  });

  it("takes a node named as { handle } the way core.run_node teaches", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const send = idOf(String(((await open()).evidence as JsonObject).view), '"Send"');
    await run("kiosk.tap", { target: { handle: send } });
    expect(context.client.commands).toEqual([{ actionType: "kiosk.tap", lasting: true, parameters: { target: "r-send" }, target: { ref: "r-send" } }]);
  });

  it("refuses unknown, stale, retired and not-offered ids, and nodes it does not run, before anything reaches the client", async () => {
    const { context, run, call, open } = setup();
    context.client.sendView(paymentScreen());
    const view = String(((await open()).evidence as JsonObject).view);
    const heading = idOf(view, '"Checkout"');
    const pay = idOf(view, '"Pay"');
    expect((await run("kiosk.tap", { target: "nzzzzzz" })).resultCode).toBe("environment.node.unknown");
    expect((await run("kiosk.tap", { target: heading })).resultCode).toBe("environment.action_not_offered");
    expect((await run("kiosk.type", { target: pay, text: "1" })).resultCode).toBe("environment.action_not_offered");
    expect((await run("kiosk.tap", {})).resultCode).toBe("environment.invalid_params");
    expect((await run("kiosk.erase", { target: pay })).resultCode).toBe("environment.node_not_runnable");
    expect((await run("builtin.control.for-each", {})).resultCode).toBe("environment.node_not_runnable");
    expect((await call("kiosk.tap", { target: pay })).resultCode).toBe("environment.unknown_tool");
    // Stale: the client moved on to a screen without Pay before the model was shown it.
    context.client.sendView(receiptScreen());
    expect((await run("kiosk.tap", { target: pay })).resultCode).toBe("environment.node.gone");
    // Back: Pay comes back and Core names it by the id it had (t1180), but the model has not been shown the view it came
    // back in, so the call is still refused before anything reaches the client.
    context.client.sendView(paymentScreen());
    expect((await run("kiosk.tap", { target: pay })).resultCode).toBe("environment.node.not_shown");
    expect(context.client.commands).toEqual([]);
  });

  it("sends the node's current ref when the view changed after the model was shown it", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const pay = idOf(String(((await open()).evidence as JsonObject).view), '"Pay"');
    const again = paymentScreen({ payRef: "r-pay-again", payFirst: false });
    context.client.sendView(again);
    await run("kiosk.tap", { target: pay });
    expect(context.client.commands).toEqual([{ actionType: "kiosk.tap", lasting: false, parameters: { target: "r-pay-again" }, target: { ref: "r-pay-again" } }]);
  });

  it("asks permission for a lasting action and does nothing when refused", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const pay = idOf(String(((await open()).evidence as JsonObject).view), '"Pay"');
    const refuse = vi.fn<AutomationStudioActionPermissionCheck>(async () => ({ permitted: false, missing: ["move_money"], requestId: "request.1" }));
    const refused = await run("kiosk.pay", { target: pay, amount: 12.5 }, refuse);
    expect(refuse).toHaveBeenCalledWith({ consequences: ["move_money"], control: { name: "Pay", kind: "button" }, verb: "pay", targets: [{ role: "target", kind: "button", name: "Pay" }], values: [expect.objectContaining({ name: "amount" })], effect: "mutate" });
    expect(refused.resultCode).toBe("permission_required");
    expect(context.client.commands).toEqual([]);
    const allow = vi.fn<AutomationStudioActionPermissionCheck>(async () => ({ permitted: true }));
    await run("kiosk.pay", { target: pay, amount: 12.5 }, allow);
    expect(allow).toHaveBeenCalledOnce();
    expect(context.client.commands).toEqual([{ actionType: "kiosk.pay", lasting: true, parameters: { target: "r-pay", amount: 12.5 }, target: { ref: "r-pay" } }]);
  });

  it("asks for a per-call lasting act and for what the model declared, and not for a plain tap", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const view = String(((await open()).evidence as JsonObject).view);
    const ask = vi.fn<AutomationStudioActionPermissionCheck>(async () => ({ permitted: true }));
    await run("kiosk.tap", { target: idOf(view, "Harbour tour") }, ask);
    expect(ask).not.toHaveBeenCalled();
    await run("kiosk.tap", { target: idOf(view, '"Send"') }, ask);
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ consequences: ["send_or_publish"], control: { name: "Send", kind: "button" } }));
    await run("kiosk.tap", { target: idOf(view, "Night ferry") }, ask, { consequences: ["create_new"] });
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ consequences: ["create_new"] }));
    expect((await run("kiosk.tap", { target: idOf(view, "Night ferry") }, ask, { consequences: ["shout"] })).resultCode).toBe("environment.consequences_unreadable");
  });

  it("answers with the view the client's reply carried, rendered with the same ids", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const view = String(((await open()).evidence as JsonObject).view);
    context.client.answer = () => ({ status: "succeeded", payload: { view: paymentScreen({ payFirst: false }) as unknown as JsonObject } });
    const result = await run("kiosk.tap", { target: idOf(view, "Night ferry") });
    const after = String((result.evidence as JsonObject).view);
    expect(idOf(after, '"Pay"')).toBe(idOf(view, '"Pay"'));
    expect(idOf(after, '"Send"')).toBe(idOf(view, '"Send"'));
    expect(result.stateDigests?.before).not.toBe(result.stateDigests?.after);
  });

  it("writes a step without running it: checked, frozen as identity, Core's written code, nothing sent and nobody asked", async () => {
    const { context, run, open } = setup();
    context.client.sendView(paymentScreen());
    const view = String(((await open()).evidence as JsonObject).view);
    const ask = vi.fn<AutomationStudioActionPermissionCheck>(async () => ({ permitted: true }));
    const written = await run("kiosk.type", { target: idOf(view, '"Amount"'), text: { $input: "amount", test: "9.00" } }, ask, { write: true });
    expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect(written.effectApplied).toBe(false);
    expect(written.draft).toMatchObject({
      actionId: "kiosk.type", written: true, proposes: true,
      ranWith: { node: "kiosk.type", parameters: { target: { attributes: { role: "field", text: "Amount", handle: "amount" } }, text: { $input: "amount", test: "9.00" } } }
    });
    expect(ask).not.toHaveBeenCalled();
    expect(context.client.commands).toEqual([]);
    expect((await run("kiosk.type", { target: idOf(view, '"Amount"') }, ask, { write: true })).resultCode).toBe("environment.invalid_params");
    // The node of the row a repeat is on is the one thing but an id a written step's target may be.
    expect((await run("kiosk.type", { target: { $row: "field" }, text: "1" }, ask, { write: true })).resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect((await run("kiosk.type", { target: { $input: "field" }, text: "1" }, ask, { write: true })).resultCode).toBe("environment.target_unsaved");
  });

  it("runs a drafted step again by identity through the no-model dispatch when Core's test replays it, and checks one without running it", async () => {
    const { context, run, call, open } = setup();
    context.client.sendView(paymentScreen());
    const send = idOf(String(((await open()).evidence as JsonObject).view), '"Send"');
    const ranWith = (await run("kiosk.tap", { target: send })).draft!.ranWith!;
    context.client.commands.length = 0;
    const moved = paymentScreen({ payFirst: false });
    const actions = moved.nodes[3]!.children!;
    actions[0] = { ...actions[0]!, ref: "r-send-moved", attributes: { ...actions[0]!.attributes, area: { x: 140, y: 460, width: 80, height: 30 } } };
    context.client.sendView(moved);
    expect((await call(RUN_NODE, { ...ranWith, replay: "verify" })).resultCode).toBe("core.replay.verified");
    expect(context.client.commands).toEqual([]);
    expect((await call(RUN_NODE, { ...ranWith, replay: "step" })).resultCode).toBe("core.replay.replayed");
    expect(context.client.commands).toEqual([{ actionType: "kiosk.tap", lasting: true, parameters: { target: "r-send-moved" }, target: { ref: "r-send-moved" } }]);
    expect((await call(RUN_NODE, { replay: "reset", from: {} })).resultCode).toBe("core.replay.reset_failed");
    context.client.sendView(receiptScreen());
    expect((await call(RUN_NODE, { ...ranWith, replay: "step" })).resultCode).toBe("core.replay.failed");
    expect(context.client.commands).toHaveLength(1);
  });

  it("makes a model-written plan's node ids into identity records", async () => {
    const { context, runtime, open } = setup();
    context.client.sendView(paymentScreen());
    const send = idOf(String(((await open()).evidence as JsonObject).view), '"Send"');
    const resolved = await runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "kiosk.tap", parameters: { target: send }, permission: permitted });
    expect(resolved).toEqual({ status: "resolved", parameters: { target: SEND_RECORD } });
    expect(await runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "kiosk.tap", parameters: { target: "nzzzzzz" }, permission: permitted })).toMatchObject({ status: "refused", issueCodes: ["environment.node.unknown"] });
    expect(await runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "other.tap", parameters: {}, permission: permitted })).toEqual({ status: "unchanged" });
  });
});
