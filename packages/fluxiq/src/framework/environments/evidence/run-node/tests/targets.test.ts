// Which node a core.run_node call reaches: only the one the model was shown
// under the id it named, checked again after a permission wait, and named only
// by an id; and what the model reads back from the client is its own words, with
// a secret in them replaced alone.

import { describe, expect, it } from "vitest";
import { type Environment, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, AUTOMATION_STUDIO_NODE_WRITTEN_CODE, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../../tests/made-up-environment.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });
const SEND_RECORD = { attributes: { role: "button", text: "Send", handle: "send", path: "screen/actions/send", area: { x: 100, y: 400, width: 80, height: 30 } } };

function setup(environment: Environment = kioskEnvironment) {
  const context = { ...kioskContext(), environment };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, permission = permitted, callId = "call.1") =>
    (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const run = (node: string, parameters: JsonObject, permission = permitted, extra: JsonObject = {}) => call(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node, parameters, consequences: [], ...extra }, permission);
  const open = async () => String(((await call("core.show_more", {}, permitted, "initial.core.show_more")).evidence as JsonObject).view);
  return { context, runtime, run, open };
}

function idOf(view: string, words: string): string {
  const id = /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${view}`);
  return id;
}

/** The payment screen as a client sends it: a secret attribute keeps its name and leaves its value out. */
function payment(over: Parameters<typeof paymentScreen>[0] = {}): EnvironmentView {
  const screened = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] => nodes.map((node) => ({
    ...node,
    attributes: Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !(node.secret ?? []).includes(name))),
    ...(node.children ? { children: screened(node.children) } : {})
  }));
  const screen = paymentScreen(over);
  return { ...screen, nodes: screened(screen.nodes) };
}

/** The payment screen with one control changed by `change`, found by its ref. */
function paymentScreenWith(ref: string, change: (node: EnvironmentNode) => EnvironmentNode): EnvironmentView {
  const edit = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] => nodes.map((node) => {
    const children = node.children ? { children: edit(node.children) } : {};
    return node.ref === ref ? change({ ...node, ...children }) : { ...node, ...children };
  });
  const screen = payment();
  return { ...screen, nodes: edit(screen.nodes) };
}

describe("core.run_node on an environment's node", () => {
  it("refuses an id whose node no longer reads as shown, with the view as it now stands, and acts on it once shown again", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    const amount = idOf(await open(), '"Amount"');
    const changed = paymentScreenWith("r-amount", (node) => ({ ...node, attributes: { ...node.attributes, value: "99.00" } }));
    context.client.sendView(changed);
    const refused = await run("kiosk.tap", { target: amount });
    expect(refused.resultCode).toBe("environment.node.changed");
    expect(String((refused.evidence as JsonObject).view)).toContain('value="99.00"');
    // The same call sent again names the node as now shown: Core's repeat guard lets that one resend through (t1142).
    expect((refused.evidence as JsonObject).diagnostics).toEqual({ resend: "accepted_once" });
    expect(context.client.commands).toEqual([]);
    await run("kiosk.tap", { target: amount });
    expect(context.client.commands).toEqual([{ actionType: "kiosk.tap", lasting: false, parameters: { target: "r-amount" }, target: { ref: "r-amount" } }]);
  });

  it("acts after a permission wait on the target's ref as it stands then, when the target is unchanged", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    const pay = idOf(await open(), '"Pay"');
    const after = payment({ payRef: "r-pay-2" });
    const meanwhile: AutomationStudioActionPermissionCheck = async () => {
      context.client.sendView(after);
      return { permitted: true };
    };
    await run("kiosk.pay", { target: pay, amount: 12.5 }, meanwhile);
    // The command goes to the ref found in the view after the wait, not the one before it, and carries nothing else.
    expect(context.client.commands).toEqual([{ actionType: "kiosk.pay", lasting: true, parameters: { target: "r-pay-2", amount: 12.5 }, target: { ref: "r-pay-2" } }]);
  });

  it("refuses rather than acts when the target went, or changed, during the permission wait", async () => {
    for (const [code, after] of [
      ["environment.node.gone", receiptScreen()],
      // An exact attribute that now names another value is another node, so its id is retired and the id is gone.
      ["environment.node.gone", paymentScreenWith("r-pay", (node) => ({ ...node, attributes: { ...node.attributes, handle: "pay-now" } }))],
      // A weighted attribute the model is not shown moved: the id still names it, but not as the node permitted.
      ["environment.node.changed", paymentScreenWith("r-pay", (node) => ({ ...node, attributes: { ...node.attributes, area: { x: 40, y: 520, width: 80, height: 30 } } }))]
    ] as const) {
      const { context, run, open } = setup();
      context.client.sendView(payment());
      const pay = idOf(await open(), '"Pay"');
      const meanwhile: AutomationStudioActionPermissionCheck = async () => {
        context.client.sendView(after);
        return { permitted: true };
      };
      const result = await run("kiosk.pay", { target: pay, amount: 12.5 }, meanwhile);
      expect(result.resultCode).toBe(code);
      expect(result.effectApplied).toBe(false);
      expect(context.client.commands).toEqual([]);
      expect((result.evidence as JsonObject).view).toEqual(expect.any(String));
      expect((result.evidence as JsonObject).settled).toBe(true);
    }
  });

  it("attaches the fresh post-navigation view when refusing with environment.node.gone", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    const amount = idOf(await open(), '"Amount"');
    context.client.sendView(receiptScreen());
    const gone = await run("kiosk.tap", { target: amount });
    expect(gone.resultCode).toBe("environment.node.gone");
    expect((gone.evidence as JsonObject).settled).toBe(true);
    expect(String((gone.evidence as JsonObject).view)).toContain("Receipt");
    expect(String((gone.evidence as JsonObject).view)).not.toContain('"Amount"');
  });

  it("withholds a secret from what the client's answer says, and nothing else", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    const send = idOf(await open(), '"Send"');
    const unchecked = { settled: true, nodes: [{ ref: "r-twice-7", attributes: { role: "row", text: "A", pin: "4321" }, secret: ["pin"] }, { ref: "r-twice-7", attributes: { role: "row", text: "B" } }] };
    context.client.answer = () => ({
      status: "failed",
      error: "failed.r-send",
      message: "Could not finish on r-send or r-pay: field PIN holds 4321, Amount has handle amount, path screen/actions/send, row r-twice-7 appears twice.",
      payload: { view: unchecked as unknown as JsonObject }
    });
    const result = await run("kiosk.tap", { target: send });
    const evidence = result.evidence as JsonObject;
    expect(evidence.message).toBe("Could not finish on r-send or r-pay: field PIN holds [withheld], Amount has handle amount, path screen/actions/send, row r-twice-7 appears twice.");
    expect(evidence.code).toBe("failed.r-send");
    expect(JSON.stringify(evidence)).not.toContain("4321");
  });

  it("leaves a client's text, data and failure record whole when they hold no secret", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    const send = idOf(await open(), '"Send"');
    context.client.answer = () => ({ status: "failed", error: "terminal.busy", message: "Payment terminal is warming up; the heading stays", payload: { data: { note: "kept at screen/heading", title: "Harbour tour" } }, failure: { category: "unexpected_state", code: "r-send.gone", retryable: true, actual: "r-send went away" } });
    const result = await run("kiosk.tap", { target: send });
    const evidence = result.evidence as JsonObject;
    expect(evidence.message).toBe("Payment terminal is warming up; the heading stays");
    expect(evidence.code).toBe("terminal.busy");
    expect(evidence.data).toEqual({ note: "kept at screen/heading", title: "Harbour tour" });
    expect(result.failure).toMatchObject({ code: "r-send.gone", actual: "r-send went away", retryable: false, effect: "ambiguous" });
  });

  it("works out the consequences again from the target found after a permission wait, and refuses more than was permitted", async () => {
    const environment = { ...kioskEnvironment, lastingAct: (made: EnvironmentActionCall) => (made.nodes.target?.mode === "live" ? "send" as const : undefined) };
    const { context, run, open } = setup(environment);
    context.client.sendView(payment());
    const pay = idOf(await open(), '"Pay"');
    const asked: string[][] = [];
    const meanwhile: AutomationStudioActionPermissionCheck = async (declaration) => {
      asked.push([...declaration.consequences]);
      context.client.sendView(paymentScreenWith("r-pay", (node) => ({ ...node, attributes: { ...node.attributes, mode: "live" } })));
      return { permitted: true };
    };
    const result = await run("kiosk.pay", { target: pay, amount: 12.5 }, meanwhile);
    expect(asked).toEqual([["move_money"]]);
    expect(result.resultCode).toBe("environment.consequences_changed");
    expect(result.effectApplied).toBe(false);
    expect(context.client.commands).toEqual([]);
  });
});

describe("a node parameter names its target only by an id", () => {
  it("refuses an identity record in a written step", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    await open();
    const written = await run("kiosk.tap", { target: SEND_RECORD }, permitted, { write: true });
    expect(written.resultCode).toBe("environment.target_unsaved");
    expect(written.resultCode).not.toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
  });

  it("refuses an identity record in a live call", async () => {
    const { context, run, open } = setup();
    context.client.sendView(payment());
    await open();
    const result = await run("kiosk.tap", { target: SEND_RECORD });
    expect(result.effectApplied).toBe(false);
    expect(context.client.commands).toEqual([]);
  });
});
