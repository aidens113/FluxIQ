// A value declared without `showToModel` is put before a model by no path of
// Core's: not the view, the view a change or a refusal answers with, the look
// Core takes for a judge, a range of a collapsed run, nor a refusal's own words.

import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { runWithAutomationStudioEvidenceBuildScope, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { coveredKioskContext } from "./covered-kiosk.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

/** Every control carries one mark in each place the model is never shown: an undeclared attribute, declared ones with `showToModel: false`, a secret it should not have sent, and its ref. */
function marked(name: string, text: string, extra: Partial<EnvironmentNode> = {}): EnvironmentNode {
  return {
    ref: `mark-ref-${name}`,
    actions: ["tap"],
    ...extra,
    attributes: { role: "button", text, handle: `mark-handle-${name}`, path: `mark-path/${name}`, stray: `mark-stray-${name}`, ...extra.attributes }
  };
}
function screen(over: { text?: string; covers?: string } = {}): EnvironmentView {
  return {
    settled: true,
    context: { title: "Checkout" },
    nodes: [
      marked("pay", over.text ?? "Pay", { attributes: { "covered-by": over.covers ?? "mark-ref-notice" } }),
      marked("notice", "Closing soon"),
      marked("pin", "Code", { secret: ["pin"], actions: ["tap", "type"], attributes: { pin: "mark-secret-pin" } }),
      marked("menu", "More", { hidden: true, children: [marked("refund", "Refund")] }),
      ...Array.from({ length: 3_000 }, (_, index) => marked(`row-${index}`, `Ticket number ${index}`, { children: [marked(`note-${index}`, `Note ${index}`, { hidden: true })] }))
    ]
  };
}

function setup() {
  const context = coveredKioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  return { context, runtime, call, tap: (target: string) => call("core.run_node", { node: "kiosk.tap", parameters: { target }, consequences: [] }) };
}
const idOf = (text: string, words: string): string => /\[(n[a-z2-7]+)\]/u.exec(text.split("\n").find((line) => line.includes(words)) ?? "")![1]!;

describe("a value the environment does not show", () => {
  it("reaches a model by no view, change, look, range or refusal", async () => {
    const { context, call, tap } = setup();
    context.client.sendView(screen());
    const answers: Record<string, unknown> = {};
    const opened = await call("core.show_more", {}, "initial.core.show_more");
    answers.view = opened.evidence;
    const view = String((opened.evidence as JsonObject).view);
    const run = /\[(run-n[a-z2-7]+)\]/u.exec(view)![1]!;
    answers.look = (await runWithAutomationStudioEvidenceBuildScope({ ...SCOPE, buildId: "build.kiosk", move: "core" }, () => call("core.show_more", {}, "core.attempt_look.1"))).evidence;
    answers.range = (await call("core.show_more", { run, startIndex: 2_000, endIndexExclusive: 2_100 })).evidence;
    answers.badRange = (await call("core.show_more", { run, startIndex: 5, endIndexExclusive: 2 })).evidence;
    answers.unknownRun = (await call("core.show_more", { run: "run-nzzzz", startIndex: 0, endIndexExclusive: 2 })).evidence;
    answers.unknown = (await tap("nzzzz")).evidence;
    answers.byRef = (await tap("mark")).evidence;
    answers.notOffered = (await call("core.run_node", { node: "kiosk.type", parameters: { target: idOf(view, '"Pay"'), text: "x" }, consequences: [] })).evidence;
    context.client.answer = () => ({ status: "failed", message: "could not take mark-secret-given", error: "mark-secret-given.refused" });
    answers.failed = (await call("core.run_node", { node: "kiosk.type", parameters: { target: idOf(view, '"Code"'), text: "mark-secret-given" }, consequences: [] })).evidence;
    context.client.answer = () => ({ status: "failed", message: "could not reach it" });
    context.client.sendView(screen({ text: "Pay now" }));
    answers.gone = (await tap(idOf(view, '"Pay"'))).evidence;
    context.client.sendView(screen({ covers: "mark-ref-unknown" }));
    answers.notShown = (await tap(idOf(view, "Ticket number 0"))).evidence;
    const shown = String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view);
    context.client.sendView(screen({ covers: "mark-ref-notice" }));
    answers.changed = (await tap(idOf(shown, '"Pay"'))).evidence;
    expect((answers.changed as JsonObject).code).toBe("environment.node.changed");
    expect(JSON.stringify(answers.look)).toContain("Pay");
    // Nor does a node the client marks hidden, by any of them.
    for (const answer of [answers.view, answers.look, answers.range]) expect(JSON.stringify(answer)).not.toMatch(/Refund|Note 2050/u);
    for (const [name, answer] of Object.entries(answers)) expect(`${name}: ${JSON.stringify(answer)}`).not.toMatch(/mark-/u);
  });

  it("stands where a client's own words or the view's context say it, and a secret there is replaced alone", async () => {
    const { context, runtime, call } = setup();
    const view = screen();
    context.client.sendView({ ...view, nodes: view.nodes.slice(0, 4), context: { title: "Checkout", where: "mark-path/pay" } });
    const shown = String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view);
    expect(shown.split("\n").slice(0, 2)).toEqual(["title: Checkout", "where: mark-path/pay"]);
    context.client.answer = () => ({ status: "failed", message: "mark-secret-given was refused by mark-handle-pay, under mark-ref-notice, at mark-path/pay" });
    const { message } = (await call("core.run_node", { node: "kiosk.type", parameters: { target: idOf(shown, '"Code"'), text: "mark-secret-given" }, consequences: [] })).evidence as JsonObject;
    expect(message).toBe("[withheld] was refused by mark-handle-pay, under mark-ref-notice, at mark-path/pay");
    expect(runtime.projectForModel!({ view: shown, message: message! })).toEqual({ view: shown, message });
  });
});
