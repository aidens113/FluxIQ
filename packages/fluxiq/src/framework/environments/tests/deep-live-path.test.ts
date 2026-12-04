// A screen a thousand levels deep, and one of ten thousand nodes, go the whole way a live call goes: the client's wire
// text in, kept, shown, named, acted on, answered with the screen after it, its effect read from the two, and recorded.
import { describe, expect, it, vi } from "vitest";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { jsonText } from "@fluxiq/contracts/json";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayServerMessage } from "../../../client-gateway/index.ts";
import { ofKind, openTrace, pairClient, traceScope } from "../../../client-gateway/tests/trace-tap-support.ts";
import { environmentNodeIdentityRecord, environmentNodeRules, environmentViewNodes } from "../../../runtime/environment-nodes/index.ts";
import { deepEnvironmentView } from "../../../runtime/environment-nodes/tests/deep-view.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../runtime/llm/index.ts";
import { environmentGatewayPort } from "../client/index.ts";
import { createEnvironmentDispatcher } from "../dispatch/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions, EnvironmentRunViews, type EnvironmentCallContext } from "../evidence/index.ts";
import { environmentNames } from "../names/index.ts";
import { EnvironmentViewStore } from "../views/index.ts";
import { kioskContext } from "./kiosk-context.ts";
import { kioskEnvironment, kioskNode } from "./made-up-environment.ts";

vi.setConfig({ testTimeout: 120_000 });
const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
type Answered = AutomationStudioLlmEvidenceToolExecutionResult & { evidence: JsonObject };

const chain = (said: string): EnvironmentView => deepEnvironmentView(1_000, (level) => level === 999
  ? kioskNode("r-last", { role: "button", text: "Take the last", value: said }, ["tap"])
  : level === 0 ? kioskNode("r-first", { role: "button", text: "Take the first" }, ["tap"]) : kioskNode(`r-${level}`, { role: "row", text: `Row ${level}` }));
const wide = (said: string): EnvironmentView => ({ settled: true, nodes: [kioskNode("r-first", { role: "button", text: "Take the first" }, ["tap"]), ...Array.from({ length: 9_998 }, (_, at): EnvironmentNode => kioskNode(`r-${at}`, { role: "row", text: `Row ${at}` })), kioskNode("r-last", { role: "button", text: "Take the last", value: said }, ["tap"])] });

/** Drives one call of an environment whose client shows `view`, and gives what each step of it said. */
async function acted(context: EnvironmentCallContext, show: () => Promise<void>, before: EnvironmentView, call: "shown" | "saved"): Promise<{ opened: Answered; answer: Answered }> {
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const run = async (callId: string, toolId: string, value: JsonObject): Promise<Answered> => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: async () => ({ permitted: true }) })) as Answered;
  await show();
  const opened = await run("initial.core.show_more", "core.show_more", {});
  const id = /\[(n[a-z0-9]+)\]/u.exec(String(opened.evidence.view).split("\n").find((line) => line.includes("Take the first")) ?? "")?.[1];
  const saved = environmentNodeIdentityRecord(context.rules, environmentViewNodes(before).find(({ ref }) => ref === "r-last")!) as unknown as JsonObject;
  const answer = await run("call.1", AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "kiosk.tap", consequences: [], parameters: { target: call === "shown" ? id! : saved }, ...(call === "saved" ? { replay: "step" } : {}) });
  return { opened, answer };
}

describe.each<[string, (said: string) => EnvironmentView]>([["a thousand levels deep", chain], ["of ten thousand nodes", wide]])("a screen %s", (_size, screen) => {
  it.each(["shown", "saved"] as const)("goes the whole way through the gateway's wire, for a %s control", async (call) => {
    const scope = traceScope();
    const trace = openTrace("trace.live");
    const gateway = new ClientGatewayService({ commandTimeoutMs: 30_000, trace: scope.source });
    const { sessionId, sent } = await pairClient(gateway, "client.kiosk", { domainId: "kiosk" });
    const names = environmentNames(kioskEnvironment);
    const rules = environmentNodeRules(kioskEnvironment);
    const port = environmentGatewayPort(gateway);
    const store = new EnvironmentViewStore(kioskEnvironment, names, port);
    store.listen();
    const context: EnvironmentCallContext = { environment: kioskEnvironment, rules, names, store, port, views: new EnvironmentRunViews(rules), dispatch: createEnvironmentDispatcher({ environment: kioskEnvironment, rules, names, store, port }) };
    const wire = (type: string, payload: unknown): string => jsonText({ id: `${type}.1`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload });
    const commands: Extract<ClientGatewayServerMessage, { type: "server.execute_action" }>[] = [];
    const push = sent.push.bind(sent);
    sent.push = (...messages) => {
      for (const message of messages) if (message.type === "server.execute_action") {
        commands.push(message);
        setTimeout(() => void gateway.receiveRaw(sessionId, wire("client.action_result", { commandId: message.payload.commandId, status: "succeeded", payload: { view: screen("taken") } })), 1);
      }
      return push(...messages);
    };

    const { opened, answer } = await scope.within(trace.recorder, async () => await acted(context, async () => {
      await gateway.receiveRaw(sessionId, wire("client.state_update", { state: { view: screen("free") }, metadata: { domainId: "kiosk", inputId: names.viewInput } }));
    }, screen("free"), call));

    expect(String(opened.evidence.view)).toContain("Take the first");
    expect(answer).toMatchObject({ resultCode: call === "shown" ? "kiosk.tap.done" : "core.replay.replayed", effectApplied: true });
    expect(commands).toHaveLength(1);
    expect((commands[0]!.payload.target as JsonObject).ref).toBe(call === "shown" ? "r-first" : "r-last");
    expect(environmentViewNodes(store.latest(sessionId)!).at(-1)!.attributes.value).toBe("taken");
    const events = await trace.events();
    expect(jsonText(ofKind(events, "inbound", "client.action_result"))).toContain("taken");
    expect(ofKind(events, "disposition", "client.action_result")[0]?.payload).toEqual({ encoding: "json", value: { disposition: "settled", error: null, delivered: { result: expect.stringMatching(/^[a-f0-9]{64}$/u), event: expect.stringMatching(/^[a-f0-9]{64}$/u) } } });
    await gateway.close();
  });

  it("goes the whole way through the environment's own parts, its reading answered with rows of the same size", async () => {
    const context = kioskContext();
    context.client.answer = () => ({ status: "succeeded", payload: { view: screen("taken") as unknown as JsonObject } });
    const { answer } = await acted(context, async () => context.client.sendView(screen("free")), screen("free"), "shown");
    expect(answer).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });

    context.client.answer = () => ({ status: "succeeded", payload: { data: { rows: [{ title: "Harbour tour", at: screen("free").nodes[0] as unknown as JsonValue }], columns: [{ key: "title" }, { key: "at" }], coverage: { complete: true } } } });
    const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
    const read = (await runtime.executeTool({ ...SCOPE, callId: "call.2", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: "kiosk.read", consequences: [], parameters: {} }, permission: async () => ({ permitted: true }) })) as Answered;
    expect(read).toMatchObject({ resultCode: "kiosk.read.done" });
    expect(jsonText(read.evidence)).toContain("Harbour tour");
  });
});
