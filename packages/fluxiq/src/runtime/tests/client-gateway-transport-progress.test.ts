// t1099: a paired client's `client.action_progress` reaches the unit of work
// (build or run) that dispatched the command, as a status-only activity event in
// Core's words, through the real gateway intake and the runtime transport. A
// progress Core cannot place -- malformed, on an unknown or settled command, or
// from another session -- is dropped, never answered with an error.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../client-gateway/index.ts";
import { automationStudioActivityHub, emitAutomationStudioActivity, runWithAutomationStudioActivity, type AutomationStudioActivityScope } from "../activity/index.ts";
import { ClientGatewayRuntimeTransport } from "../index.ts";

const PROJECT = "project.transport-progress";
const BUILD: AutomationStudioActivityScope = { kind: "build", id: "build.transport-progress", projectId: PROJECT };

let events: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  events = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => { if (event.subject.projectId === PROJECT) events.push(event); });
});
afterEach(() => unsubscribe());

type Harness = { gateway: ClientGatewayService; sessionId: string; commandId: string; settled: Promise<unknown> };

/** A paired client and a click dispatched from inside the build's unit of work, which started a row for it first. */
async function dispatchFromBuild(): Promise<Harness> {
  const gateway = new ClientGatewayService({ commandTimeoutMs: 5_000 });
  const sessionId = await pair(gateway, "extension.progress");
  const transport = new ClientGatewayRuntimeTransport({ gateway });
  const settled = runWithAutomationStudioActivity(BUILD, () => {
    emitAutomationStudioActivity({ phase: "exploring", label: "Pressing “Next page”", detail: { kind: "tool", title: "Pressing “Next page”", status: "started" } });
    return transport.dispatch({ kind: "execute_action", lasting: true, domainId: "web-automation", actionType: "web.dom.click" });
  });
  const commandId = await sentCommandId(gateway, sessionId);
  expect(commandId).not.toBe("");
  events = [];
  return { gateway, sessionId, commandId, settled };
}

/** The id of the last action command sent to `sessionId`, once it is on its way. */
async function sentCommandId(gateway: ClientGatewayService, sessionId: string): Promise<string> {
  for (let turn = 0; turn < 50; turn += 1) {
    const executes = gateway.outbound(sessionId).filter((sent) => sent.type === "server.execute_action");
    const last = executes[executes.length - 1];
    if (last?.type === "server.execute_action") return last.payload.commandId;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return "";
}

describe("a client's progress on a running command (t1099)", () => {
  it("is said as a status-only event on the build that sent the command, and the result ends it", async () => {
    const h = await dispatchFromBuild();

    await h.gateway.receive(h.sessionId, message("client.action_progress", { commandId: h.commandId, kind: "page_loading", reason: "new_tab", seconds: 4 }));
    await h.gateway.receive(h.sessionId, message("client.action_progress", { commandId: h.commandId, kind: "acting" }));

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ activityId: `build:${BUILD.id}`, phase: "exploring", label: "Waiting for the new destination to load", status: { kind: "page_loading", text: "Waiting for the new destination to load", seconds: 4 } });
    expect(events[0]).not.toHaveProperty("detail");
    expect(events[1]).toMatchObject({ activityId: `build:${BUILD.id}`, phase: "exploring", label: "Pressing “Next page”" });
    expect(events[1]).not.toHaveProperty("status");
    expect(events[1]).not.toHaveProperty("detail");

    await h.gateway.receive(h.sessionId, message("client.action_result", { commandId: h.commandId, status: "succeeded" }));
    await h.settled;
    events = [];
    await h.gateway.receive(h.sessionId, message("client.action_progress", { commandId: h.commandId, kind: "humanness" }));
    expect(events).toEqual([]);
    await h.gateway.close();
  });

  it("drops a malformed progress, one on an unknown command and one from another session, without a word to the client", async () => {
    const h = await dispatchFromBuild();
    const other = await pair(h.gateway, "extension.other");
    const sentBefore = h.gateway.outbound(h.sessionId).length;

    // What an untrusted client may put on the wire, not what the contract allows: sent as raw text.
    for (const payload of [
      { commandId: "command.unknown", kind: "humanness" },
      { commandId: h.commandId, kind: "dreaming" },
      { commandId: "", kind: "humanness" },
      { kind: "humanness" },
      "not an object"
    ]) {
      await h.gateway.receiveRaw(h.sessionId, JSON.stringify({ id: "message.raw", type: "client.action_progress", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload }));
    }
    await h.gateway.receive(other, message("client.action_progress", { commandId: h.commandId, kind: "humanness" }));

    expect(events).toEqual([]);
    expect(h.gateway.outbound(h.sessionId).slice(sentBefore)).toEqual([]);
    expect(h.gateway.outbound(other).filter((sent) => sent.type === "server.error")).toEqual([]);
    // The command still waits for its own answer.
    await h.gateway.receive(h.sessionId, message("client.action_result", { commandId: h.commandId, status: "succeeded" }));
    await expect(h.settled).resolves.toMatchObject({ status: "succeeded" });
    await h.gateway.close();
  });

  it("says nothing for a command dispatched outside every unit of work", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 5_000 });
    const sessionId = await pair(gateway, "extension.unscoped");
    const transport = new ClientGatewayRuntimeTransport({ gateway });
    const settled = transport.dispatch({ kind: "execute_action", lasting: true, domainId: "web-automation", actionType: "web.dom.click" });
    const commandId = await sentCommandId(gateway, sessionId);
    expect(commandId).not.toBe("");
    await gateway.receive(sessionId, message("client.action_progress", { commandId, kind: "humanness" }));
    expect(events).toEqual([]);
    await gateway.receive(sessionId, message("client.action_result", { commandId, status: "succeeded" }));
    await settled;
    await gateway.close();
  });
});

async function pair(gateway: ClientGatewayService, clientId: string): Promise<string> {
  const session = gateway.connect({});
  await gateway.receive(session.sessionId, message("client.hello", {
    clientId,
    clientType: "extension",
    name: "Web Extension",
    capabilities: [{ id: "web.actions", kind: "action", actionTypes: ["web.dom.click"], metadata: { domainId: "web-automation" } }],
    metadata: { domainId: "web-automation" }
  }));
  const pairingCode = gateway.snapshot().pairings.find((pairing) => pairing.requestedBySessionId === session.sessionId)?.pairingCode ?? "";
  await gateway.approvePairing(pairingCode, { approvedByUserId: "user.progress" });
  return session.sessionId;
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `message.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
