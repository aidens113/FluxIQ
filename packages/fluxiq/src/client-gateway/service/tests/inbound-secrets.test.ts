// Secret values of environment nodes never get past the gateway's inbound
// door: a client that sends one anyway has it dropped before the trace, the
// session snapshot, the command's waiter or any event listener sees the
// message. Synthetic values only.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../core/index.ts";
import { ClientGatewayService, type ClientGatewayEvent } from "../../index.ts";
import { clientMessage, ofKind, openTrace, pairClient, traceScope } from "../../tests/trace-tap-support.ts";

const SECRET = "synthetic-secret-8146";

function codeNode(): JsonObject {
  return { ref: "r-code", attributes: { role: "field", text: "Code", value: SECRET }, secret: ["value"], children: [{ ref: "r-hint", attributes: { text: "4 digits" } }] };
}

function viewWithSecret(): JsonObject {
  return { settled: true, nodes: [codeNode()] };
}

const screenedNode = { ref: "r-code", attributes: { role: "field", text: "Code" }, secret: ["value"], children: [{ ref: "r-hint", attributes: { text: "4 digits" } }] };

describe("the gateway's inbound door and secret values", () => {
  it("drops them from a state update, a recorded act and an action result before anyone reads them", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1_000 });
    const client = await pairClient(gateway, "client.secret", { domainId: "kiosk" });
    const seen: ClientGatewayEvent[] = [];
    gateway.onEvent((event) => { seen.push(event); });

    await gateway.receiveRaw(client.sessionId, JSON.stringify(clientMessage("client.state_update", { state: { view: viewWithSecret() }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } })));
    await gateway.receive(client.sessionId, clientMessage("client.recording_event", { domainId: "kiosk", eventType: "pressed", payload: { node: codeNode() }, target: { node: codeNode() } }));
    const response = gateway.executeAction(client.sessionId, { lasting: true, actionType: "kiosk.type" });
    await gateway.receiveRaw(client.sessionId, JSON.stringify(clientMessage("client.action_result", { commandId: response.commandId, status: "succeeded", payload: { view: viewWithSecret() } })));
    const result = await response.result;

    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect(JSON.stringify(gateway.snapshot())).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect((result.payload as { view: { nodes: unknown[] } }).view.nodes[0]).toEqual(screenedNode);
    const update = seen.find((event) => event.type === "client.state_update");
    expect(update?.type === "client.state_update" ? update.message.payload.state : undefined).toEqual({ view: { settled: true, nodes: [screenedNode] } });
    await gateway.close();
  });

  it("records the message a trace keeps as Core handled it, without the value", async () => {
    const scope = traceScope();
    const trace = openTrace("trace.secret");
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1_000, trace: scope.source });
    const client = await pairClient(gateway, "client.traced", { domainId: "kiosk" });
    const response = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { lasting: true, actionType: "kiosk.type" }));
    await gateway.receiveRaw(client.sessionId, JSON.stringify(clientMessage("client.state_update", { state: { view: viewWithSecret() }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } })));
    await gateway.receiveRaw(client.sessionId, JSON.stringify(clientMessage("client.action_result", { commandId: response.commandId, status: "succeeded", payload: { view: viewWithSecret() } })));
    await response.result;

    const events = await trace.events();
    expect(ofKind(events, "inbound", "client.state_update")).toHaveLength(1);
    expect(ofKind(events, "inbound", "client.action_result")).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    await gateway.close();
  });

  it("withholds a value it drops where the client's own words repeat it, before anyone reads them", async () => {
    const scope = traceScope();
    const trace = openTrace("trace.words");
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1_000, trace: scope.source });
    const client = await pairClient(gateway, "client.words", { domainId: "kiosk" });
    const seen: ClientGatewayEvent[] = [];
    gateway.onEvent((event) => { seen.push(event); });
    const response = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { lasting: true, actionType: "kiosk.type" }));
    await gateway.receiveRaw(client.sessionId, JSON.stringify(clientMessage("client.action_result", {
      commandId: response.commandId,
      status: "failed",
      message: `The code ${SECRET} was refused.`,
      error: `refused:${SECRET}`,
      failure: { category: "action_failed", code: `kiosk.${SECRET}`, retryable: false, stage: "execution", expected: "a code the kiosk takes", actual: `${SECRET} was refused` },
      payload: { view: viewWithSecret() }
    })));
    const result = await response.result;
    await gateway.receive(client.sessionId, clientMessage("client.error", { message: `Could not read ${SECRET} back.`, code: "kiosk.read_back", metadata: { node: codeNode() } }));

    expect(result).toMatchObject({ message: "The code [withheld] was refused.", error: "refused:[withheld]", failure: { code: "kiosk.[withheld]", expected: "a code the kiosk takes", actual: "[withheld] was refused" } });
    const error = seen.find((event) => event.type === "client.error");
    expect(error?.type === "client.error" ? error.message.payload.message : undefined).toBe("Could not read [withheld] back.");
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect(JSON.stringify(await trace.events())).not.toContain(SECRET);
    await gateway.close();
  });

  it("passes a message with no secret value through as it came", async () => {
    const scope = traceScope();
    const trace = openTrace("trace.plain");
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1_000, trace: scope.source });
    const client = await pairClient(gateway, "client.plain", { domainId: "kiosk" });
    const response = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { lasting: true, actionType: "kiosk.read" }));
    const raw = JSON.stringify(clientMessage("client.action_result", { commandId: response.commandId, status: "succeeded", payload: { data: { rows: 3 } } }));
    await gateway.receiveRaw(client.sessionId, raw);
    await response.result;
    expect(ofKind(await trace.events(), "inbound", "client.action_result")[0]?.payload).toEqual({ encoding: "text", text: raw });
    await gateway.close();
  });
});
