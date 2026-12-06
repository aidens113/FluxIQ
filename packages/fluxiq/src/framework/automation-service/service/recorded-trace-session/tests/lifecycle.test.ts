// Offline recorded trace sessions run inside an authenticated FluxNode's actingFor scope;
// lifecycle.ts must pin ClientGatewayRuntimeTransport.actingFor to the virtual session id so
// dispatches target the virtual trace client instead of being rejected for operatorUserId/session mismatch.
import { afterEach, describe, expect, it } from "vitest";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayClientHello,
  type ClientGatewayServerMessage,
  type ClientGatewaySession,
  type ClientGatewayTraceStore,
} from "../../../../../client-gateway/index.ts";
import { ClientGatewayRuntimeTransport } from "../../../../../runtime/index.ts";
import { AutomationStudioChannelScope } from "../../../environment/index.ts";
import { automationStudioRecordedTraceLifecycle } from "../lifecycle.ts";

const CAPABILITY = { id: "example.actions", kind: "action" as const, actionTypes: ["example.read"] };
const LIVE_HELLO: ClientGatewayClientHello = { clientId: "client.live", clientType: "custom", name: "Live client", capabilities: [CAPABILITY] };
const TRACE_HELLO: ClientGatewayClientHello = { clientId: "client.trace", clientType: "custom", name: "Trace client", capabilities: [CAPABILITY] };

const gateways: ClientGatewayService[] = [];
afterEach(async () => {
  for (const gateway of gateways.splice(0)) await gateway.close();
});

async function pairLiveClient(gateway: ClientGatewayService, operatorUserId: string, dispatched: string[]): Promise<string> {
  let sessionId = "";
  const session = gateway.connect({
    socket: {
      send: (raw) => {
        const message = JSON.parse(raw) as ClientGatewayServerMessage;
        if (message.type !== "server.execute_action") return;
        dispatched.push(`live:${message.payload.actionType}`);
        void gateway.receiveRaw(
          sessionId,
          JSON.stringify({
            id: `live.${message.payload.commandId}`,
            type: "client.action_result",
            protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
            timestamp: 1,
            payload: { commandId: message.payload.commandId, status: "succeeded", payload: { from: "live" } },
          })
        );
      },
    },
  });
  sessionId = session.sessionId;
  await gateway.receive(sessionId, { id: "hello.live", type: "client.hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 0, payload: LIVE_HELLO });
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === sessionId);
  if (!pairing) throw new Error("expected pairing request for live session");
  await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: operatorUserId });
  return sessionId;
}

describe("automationStudioRecordedTraceLifecycle", () => {
  it("scopes transport actingFor to the virtual trace session even inside an authenticated FluxNode actingFor frame", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 5_000, channelScope: AutomationStudioChannelScope.gatewaySource });
    gateways.push(gateway);
    const dispatched: string[] = [];
    const liveSessionId = await pairLiveClient(gateway, "user.ana", dispatched);
    const transport = new ClientGatewayRuntimeTransport({ gateway });

    const sourceStore = {
      readManifest: async () => ({ episodeId: "ep.1", origin: { kind: "live" }, clockOrigin: { epochMs: 1_000 } }),
    } as unknown as ClientGatewayTraceStore;

    let virtualSession: ClientGatewaySession | undefined;
    let innerActing: ReturnType<typeof ClientGatewayRuntimeTransport.acting> | undefined;

    const outcome = await ClientGatewayRuntimeTransport.actingFor(
      { sessionId: liveSessionId, operatorUserId: "user.ana" },
      async () => {
        const ran = await automationStudioRecordedTraceLifecycle(
          { source: { store: sourceStore, traceId: "trace.1" }, gateway },
          async () => ({
            report: () => ({ refusal: null }),
            sessionView: () => ({ source: "recorded" as const, view: TRACE_HELLO }),
            attach: (scopeId) => {
              virtualSession = gateway.attachScopedSession({
                scopeId,
                hello: TRACE_HELLO,
                socket: {
                  send: (raw) => {
                    const message = JSON.parse(raw) as ClientGatewayServerMessage;
                    if (message.type !== "server.execute_action") return;
                    dispatched.push(`virtual:${message.payload.actionType}`);
                    void gateway.receiveRaw(
                      virtualSession!.sessionId,
                      JSON.stringify({
                        id: `virtual.${message.payload.commandId}`,
                        type: "client.action_result",
                        protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
                        timestamp: 1,
                        payload: { commandId: message.payload.commandId, status: "succeeded", payload: { from: "virtual" } },
                      })
                    );
                  },
                },
              });
              return virtualSession;
            },
            deliverOpening: async () => undefined,
            settled: async () => undefined,
          }),
          async () => {
            innerActing = ClientGatewayRuntimeTransport.acting();
            return await transport.dispatch({ kind: "execute_action", actionType: "example.read", parameters: {}, lasting: false });
          }
        );
        expect(ClientGatewayRuntimeTransport.acting()).toEqual({ sessionId: liveSessionId, operatorUserId: "user.ana" });
        return ran;
      }
    );

    expect(outcome.status).toBe("ran");
    if (outcome.status !== "ran") throw new Error("expected ran");
    expect(innerActing).toEqual({ sessionId: virtualSession!.sessionId });
    expect(outcome.trial).toMatchObject({ status: "succeeded", payload: { from: "virtual" } });
    expect(dispatched).toEqual(["virtual:example.read"]);
  });
});
