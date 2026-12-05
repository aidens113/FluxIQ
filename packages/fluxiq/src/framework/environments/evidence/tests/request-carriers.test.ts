// Every carrier of a model's request, packed as Core packs it and projected as
// the provider is sent it: what the kiosk does not show is in none of them, and
// what Core, the person and a view say is whole in all of them, whatever the
// hidden values of a screen are.

import type { ClientGatewayEvent, ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import { withoutEnvironmentSecretValues, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { automationStudioLlmProviderWithModelProjection, packAutomationStudioLlmContext, type AutomationStudioLlmEvidenceToolExecutionResult, type AutomationStudioLlmHarnessInput, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { fakeKioskClient } from "../../tests/fake-client.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentNames } from "../../names/index.ts";
import { EnvironmentViewStore } from "../../views/index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });
const MARK = /mark-/u;
/** One entry of a call's evidence, and the loop's whole slot. */
type Entry = { callId: string; toolId: string; value: JsonValue };

function setup() {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  /** The packet Core packs for `input`, and the same packet as the provider receives it. */
  const request = async (input: Partial<AutomationStudioLlmHarnessInput>) => {
    const packed = packAutomationStudioLlmContext({ ...SCOPE, taskKind: "evidence_tool_decision", instructions: INSTRUCTIONS, deniedEvidenceKeys: runtime.deniedEvidenceKeys, ...input } as AutomationStudioLlmHarnessInput);
    const received: AutomationStudioLlmTaskRequest[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "fake", model: "fake-1" },
      runTask: async (sent) => {
        received.push(sent);
        return { ok: true };
      }
    };
    await automationStudioLlmProviderWithModelProjection(provider, runtime.projectForModel).runTask({ requestId: "r", taskKind: packed.taskKind, context: packed } as unknown as AutomationStudioLlmTaskRequest);
    return { packed: packed as unknown as JsonObject, sent: received[0]!.context as unknown as JsonObject };
  };
  return { context, runtime, call, request };
}

const INSTRUCTIONS = [{ schemaVersion: "0.1", instructionId: "instruction.asked", projectId: SCOPE.projectId, flowId: SCOPE.flowId, scope: { kind: "flow", ...SCOPE }, title: "What to do", body: "Follow the instructions: put the input of step 2 in the view, as JSON like {\"attributes\": {\"path\": 128}}.", status: "active", priority: 1, revision: 1, createdAt: 1, updatedAt: 1 }] as unknown as AutomationStudioLlmHarnessInput["instructions"];
const loop = (evidence: Entry[]): NonNullable<AutomationStudioLlmHarnessInput["evidenceLoop"]> => ({
  iteration: 1,
  tools: [{ toolId: "core.show_more", description: "Show more of the view.", inputSchema: { type: "object", properties: { attributes: { type: "object" }, path: { type: "string" } } }, effect: "observe" }],
  evidence,
  decisionSchema: { type: "object", properties: { attributes: { type: "object", properties: { input: { type: "string" } } } } },
  completionSchema: { type: "object", properties: { attributes: { type: "object" } } },
  canComplete: true
} as unknown as NonNullable<AutomationStudioLlmHarnessInput["evidenceLoop"]>);
const idOf = (view: string, words: string): string => /\[(n[a-z2-7]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")![1]!;
const RECORD: JsonObject = { attributes: { role: "button", text: "Pay", handle: "mark-handle", path: "mark-path/pay", stray: "mark-stray" } };
const ROW: JsonObject = { title: "Night ferry", item: { rowNode: { attributes: { role: "row", text: "Night ferry", handle: "mark-handle-row" } }, attributes: { path: { at: "mark-path-row" } } }, not_shown: { attributes: { staff: "mark-staff" }, capturedOnly: true } };

/** A screen with a mark in every place the model is never shown: a ref, an unshown attribute, an undeclared one and a secret input. */
function marked(path = "mark-path/list", list = "Tickets"): EnvironmentView {
  const pay = kioskNode("mark-ref-pay", { role: "button", text: "Pay", handle: "mark-handle", path: "mark-path/pay", stray: "mark-stray" }, ["tap"]);
  const code = kioskNode("mark-ref-code", { role: "field", text: "Code", value: "mark-secret-typed", pin: "mark-secret-pin" }, ["type"], { secret: ["value", "pin"] });
  return { settled: true, context: { title: "Checkout" }, nodes: [pay, code, kioskNode("mark-ref-list", { role: "list", text: list, path }, ["read"])] };
}

describe("what the kiosk does not show", () => {
  it("is in no carrier of a decision's request: the view, an answer, a message, a failure, a preview, a refusal or the draft", async () => {
    const { context, call, request } = setup();
    context.client.sendView(marked());
    const opened = await call("core.show_more", {}, "initial.core.show_more");
    const view = String((opened.evidence as JsonObject).view);
    // Every answer comes through the gateway's door, which drops a secret as it arrives: of a secret a client's words repeat, Core knows what was given.
    context.client.answer = () => withoutEnvironmentSecretValues({ status: "failed" as const, payload: { view: marked() as unknown as JsonObject }, error: "mark-secret-typed.failed", message: "could not enter mark-secret-typed in Code", failure: { category: "unexpected_state" as const, code: "mark-secret-typed", retryable: false, expected: "mark-secret-typed", actual: "no mark-secret-typed" } });
    const failed = await call("core.run_node", { node: "kiosk.type", parameters: { target: idOf(view, '"Code"'), text: "mark-secret-typed" }, consequences: [] });
    const item = kioskNode("mark-ref-row", { role: "row", text: "Night ferry", handle: "mark-handle-row", pin: "mark-secret-row" }, [], { secret: ["pin"] }) as EnvironmentNode;
    context.client.answer = () => withoutEnvironmentSecretValues({ status: "succeeded" as const, payload: { data: [{ title: "Night ferry", item }] as unknown as JsonValue } });
    const rows = await call("core.run_node", { node: "kiosk.read", parameters: {}, consequences: [] });
    const refused = await call("core.run_node", { node: "kiosk.type", parameters: { target: idOf(view, '"Pay"'), text: "x" }, consequences: [] });
    context.client.answer = () => ({ status: "succeeded", payload: { view: marked("mark-path/later", "Ferries") as unknown as JsonObject } });
    const { control, changed, input, toggle, chosen } = (await call("core.run_node", { node: "kiosk.tap", parameters: { target: idOf(view, '"Pay"') }, consequences: [] })).draft!;
    expect(control).toBe("Pay");
    const facts = { control, changed, input, toggle: toggle ?? null, chosen: chosen ?? null };
    const draft = { steps: [{ position: 1, actionId: "kiosk.pay", input: { node: "kiosk.pay", parameters: { target: RECORD, list: [{ target: RECORD }] } }, facts }], words: "The Flow so far." };
    const carriers: Record<string, JsonValue> = { view: opened.evidence, message: failed.evidence, failure: (failed.failure ?? null) as unknown as JsonValue, preview: rows.evidence, refusal: refused.evidence, draft: draft as unknown as JsonValue };
    for (const [name, value] of Object.entries(carriers)) {
      const { sent } = await request({ evidenceLoop: loop([{ callId: name, toolId: "core.run_node", value }]) });
      expect(`${name}: ${JSON.stringify(sent)}`).not.toMatch(MARK);
    }
    expect((failed.evidence as JsonObject).message).toBe("could not enter [withheld] in Code");
    expect(JSON.stringify(rows.evidence)).toContain("Night ferry");
    expect(view).toContain('field "Code"');
  });

  it("is in no carrier of a judge's or a repair's request: the trail, the Flow's steps, the rows, the diffs and the history", async () => {
    const { request, runtime } = setup();
    const judged = runtime.projectJudgeEvidence!({ source: "flow-attempt", definitionId: "kiosk.pay", evidence: { evidence: { success: true, parameters: { target: RECORD }, rows: [ROW], result: { data: [ROW] } }, source: { nodeId: "n1", attemptId: "a1" } } }) as unknown as JsonObject;
    const resultSummary = { trail: [{ step: 1, asked: { parameters: { target: RECORD } }, evidence: judged }], flowShape: [{ nodeId: "n1", parameters: { target: RECORD } }], recordSets: [{ rows: [ROW], sampleRows: [ROW] }] };
    const conversation = [{ turnId: "t1", ordinal: 1, author: "person", text: "Pay for the Night ferry." }];
    for (const taskKind of ["loop_verification", "runtime_diagnosis", "runtime_patch"] as const) {
      const { packed, sent } = await request({ taskKind, runId: "run.1", resultSummary, conversation, stateDiffs: [{ target: RECORD }], routeHistory: [{ rows: [ROW] }], relevantRuns: [{ steps: [RECORD] }], relevantAdaptations: [{ plan: { target: RECORD } }], availableActions: [{ example: { target: RECORD } }] } as unknown as Partial<AutomationStudioLlmHarnessInput>);
      expect(`${taskKind}: ${JSON.stringify(packed)}`).toMatch(MARK);
      expect(`${taskKind}: ${JSON.stringify(sent)}`).not.toMatch(MARK);
      expect(sent.instructions).toEqual(packed.instructions);
      expect(sent.conversation).toEqual(packed.conversation);
      expect(sent.resultSummary).toMatchObject({ flowShape: [{ parameters: { target: { attributes: { role: "button", text: "Pay" } } } }], recordSets: [{ rows: [{ title: "Night ferry", item: { rowNode: { attributes: { role: "row", text: "Night ferry" } } }, not_shown: { capturedOnly: true } }] }] });
    }
  });

  it("is in none of the words a call is told by", async () => {
    const { context, call, runtime } = setup();
    context.client.sendView(marked());
    const view = String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view);
    for (const words of ['"Pay"', '"Code"']) {
      const told = runtime.describeCall!({ ...SCOPE, toolId: "core.run_node", value: { node: "kiosk.tap", parameters: { target: idOf(view, words) } } });
      expect(JSON.stringify([told?.target, told?.text])).not.toMatch(MARK);
    }
  });
});

describe("a request on a screen whose hidden values are ordinary words", () => {
  const ordinary = ["input", "step", "view", "instructions", "128", "core", "evidence", "Show more of the view.", "JSON", "path"];
  const labels = ["{\"attributes\":{\"handle\":\"x\",\"path\":\"y\"}}", "{'attributes': {'path': 'z'}}", "attributes: {", "\\\"handle\\\": 1", "Put {input} here"];
  const screen = (): EnvironmentView => ({
    settled: true,
    nodes: [
      ...ordinary.map((word, index) => kioskNode(word, { role: "row", text: `Row ${index}`, handle: word, path: word, stray: word, pin: word }, ["tap"], { secret: ["pin"] })),
      ...labels.map((text, index) => kioskNode(`label-${index}`, { role: "button", text }, ["tap"]))
    ]
  });

  it("is sent exactly as Core packed it, instructions, schemas, keys, numbers, view and all", async () => {
    const { context, call, request } = setup();
    context.client.sendView(screen());
    const opened = await call("core.show_more", {}, "initial.core.show_more");
    const { packed, sent } = await request({ evidenceLoop: loop([{ callId: "initial", toolId: "core.show_more", value: opened.evidence }, { callId: "c2", toolId: "core.run_node", value: { step: 128, input: "view", path: ["instructions"] } }]) });
    expect(JSON.stringify(sent)).toBe(JSON.stringify(packed));
    const view = String((opened.evidence as JsonObject).view);
    for (const label of labels) expect(view).toContain(JSON.stringify(label));
    expect(JSON.stringify(sent.instructions)).toContain("Follow the instructions: put the input of step 2 in the view");
    expect(JSON.stringify(sent)).not.toContain("withheld");
  });

  it("shows the rows a read captured whole, whatever they repeat of the screen's refs, its unshown attributes and its secrets", async () => {
    const { context, call, request } = setup();
    context.client.sendView(screen());
    await call("core.show_more", {}, "initial.core.show_more");
    const rows = ordinary.map((word, index) => ({ text: `${word} of row ${index}`, value: index % 2 ? word : 128, node: kioskNode(word, { role: "row", text: word, path: word, pin: word }, ["tap"], { secret: ["pin"] }) }));
    context.client.answer = () => withoutEnvironmentSecretValues({ status: "succeeded" as const, payload: { data: rows as unknown as JsonValue } });
    const read = await call("core.run_node", { node: "kiosk.read", parameters: {}, consequences: [] });
    const { sent } = await request({ evidenceLoop: loop([{ callId: "c2", toolId: "core.run_node", value: read.evidence }]) });
    const said = ((read.evidence as JsonObject).data as JsonObject).rows as JsonValue[][];
    expect(said.map((row) => row.slice(0, 2))).toEqual(rows.slice(0, 5).map(({ text, value }) => [text, value]));
    expect(JSON.stringify(sent)).toContain(JSON.stringify(said).slice(1, -1));
    expect(JSON.stringify(sent)).not.toContain("withheld");
  });

  it("says the same whatever another session's screens hold or show, and so does a client's message", async () => {
    const said = async (others: readonly EnvironmentView[]) => {
      const client = fakeKioskClient();
      const listeners = new Set<(event: ClientGatewayEvent) => void>();
      const listen = (handler: (event: ClientGatewayEvent) => void) => {
        listeners.add(handler);
        return () => listeners.delete(handler);
      };
      const port = Object.assign(client, { onEvent: listen });
      const own = kioskContext();
      const names = environmentNames(kioskEnvironment);
      const store = new EnvironmentViewStore(kioskEnvironment, names, port);
      store.listen();
      const context = { ...own, store, port };
      const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(kioskEnvironment));
      const from = (sessionId: string, view: EnvironmentView, message: number) => {
        const session = { ...client.sessions()[0]!, sessionId } as ClientGatewaySession;
        for (const handler of listeners) handler({ type: "client.state_update", session, message: { id: `m.${message}`, type: "client.state_update", protocolVersion: "1", timestamp: message, payload: { state: { view: view as unknown as JsonObject }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } } } });
      };
      from(client.sessions()[0]!.sessionId, marked(), 1);
      others.forEach((view, index) => from("session.other", view, index + 2));
      const call = async (toolId: string, value: JsonObject, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
      const view = String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view);
      client.answer = () => ({ status: "failed", message: "terminal 7781 is busy; mark-handle did not answer" });
      const target = /\[(n[a-z2-7]+)\] button "Pay"/u.exec(view)![1]!;
      const { message } = (await call("core.run_node", { node: "kiosk.tap", parameters: { target }, consequences: [] })).evidence as JsonObject;
      return { message, sent: runtime.projectForModel!({ view: view.replace(/n[a-z2-7]{4,}/gu, "id"), note: "terminal 7781 is busy", target: RECORD }) };
    };
    const hides: EnvironmentView = { settled: true, nodes: [kioskNode("7781", { role: "text", text: "Away", handle: "terminal", pin: "7781" }, [], { secret: ["pin"] })] };
    const shows: EnvironmentView = { settled: true, nodes: [kioskNode("r", { role: "text", text: "mark-handle" })] };
    const alone = await said([]);
    expect(alone.message).toBe("terminal 7781 is busy; mark-handle did not answer");
    expect(await said([hides])).toEqual(alone);
    expect(await said([shows, hides])).toEqual(alone);
  });
});

describe("a request's work", () => {
  it("grows with what a screen says, whatever it is spelled like", async () => {
    const took = async (characters: number): Promise<number> => {
      const { context, call, request } = setup();
      const text = "{".repeat(characters);
      context.client.sendView({ settled: true, nodes: [kioskNode("r", { role: "button", text }, ["tap"])] });
      const opened = await call("core.show_more", {}, "initial.core.show_more");
      const started = performance.now();
      const { sent } = await request({ evidenceLoop: loop([{ callId: "initial", toolId: "core.show_more", value: opened.evidence }]) });
      const spent = performance.now() - started;
      expect(JSON.stringify(sent)).toContain(text);
      return spent;
    };
    await took(1_000);
    const small = Math.min(await took(25_000), await took(25_000));
    const large = Math.min(await took(200_000), await took(200_000));
    // Eight times the text: eight times the work, where work on every pair of characters would be 64.
    expect((large + 20) / (small + 20)).toBeLessThan(20);
  });
});
