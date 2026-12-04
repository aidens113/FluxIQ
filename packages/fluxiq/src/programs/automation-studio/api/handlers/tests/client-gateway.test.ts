// Covers handlers/client-gateway.ts.

import { afterEach, describe, expect, it } from "vitest";

import { GlobalProgramApiRegistry, type ProgramApiRegistrationParams } from "../../../../_shared/api.ts";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService } from "../../../../../client-gateway/index.ts";
import { AutomationStudioService } from "../../../../../framework/automation-service/service.ts";
import { AutomationStudioClientGatewayBridge } from "../../../../../runtime/recording/client-gateway/index.ts";

import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../api-contracts/automation.ts";
import { cacheActor } from "./test-actor.ts";
import { createCacheApiTestService } from "./test-service.ts";
import { registerAutomationStudioApi } from "../index.ts";
import { registerClientGatewayEndpoints } from "../client-gateway.ts";

describe("Automation Studio Client Gateway paging API", () => {
  it("returns summary counts and opaque stable pages capped by the handler", async () => {
    const { service, cleanup } = await createCacheApiTestService();
    const gateway = new ClientGatewayService();
    try {
      for (let index = 0; index < 125; index += 1) {
        const session = gateway.connect();
        await gateway.receive(session.sessionId, {
          protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
          id: `message.${index}`,
          type: "client.hello",
          timestamp: index + 1,
          payload: { clientId: `client-${String(index).padStart(4, "0")}`, clientType: "extension", name: `Client ${String(index).padStart(4, "0")}` }
        });
      }
      const registry = new GlobalProgramApiRegistry();
      registerAutomationStudioApi(registry, service, undefined, undefined, gateway);
      const snapshot = await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.clientGatewaySnapshot, scope: {}, actor: cacheActor("user.gateway"), payload: {} });
      expect(snapshot.payload).toMatchObject({ counts: { sessions: 125, pairings: 125, trustedClients: 0 }, sessions: [], pairings: [], trustedClients: [] });

      const first = await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listClientGatewayItems, scope: {}, actor: cacheActor("user.gateway"), payload: { kind: "sessions", limit: 500 } });
      const firstPayload = first.payload as { items: Array<{ sessionId: string }>; page: { total: number; limit: number; nextCursor: string | null; hasMore: boolean } };
      expect(firstPayload.page).toMatchObject({ total: 125, limit: 200, hasMore: false });
      expect(firstPayload.items).toHaveLength(125);

      const pageOne = await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listClientGatewayItems, scope: {}, actor: cacheActor("user.gateway"), payload: { kind: "sessions", limit: 50 } });
      const one = pageOne.payload as typeof firstPayload;
      expect(one).toMatchObject({ page: { total: 125, limit: 50, hasMore: true } });
      expect(one.items).toHaveLength(50);
      const pageTwo = await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listClientGatewayItems, scope: {}, actor: cacheActor("user.gateway"), payload: { kind: "sessions", limit: 50, cursor: one.page.nextCursor } });
      const two = pageTwo.payload as typeof firstPayload;
      expect(two.items).toHaveLength(50);
      expect(new Set([...one.items, ...two.items].map((item) => item.sessionId)).size).toBe(100);

      const mismatched = await registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listClientGatewayItems, scope: {}, actor: cacheActor("user.gateway"), payload: { kind: "sessions", limit: 50, search: "changed", cursor: one.page.nextCursor } });
      expect(mismatched).toMatchObject({ ok: false, error: expect.stringMatching(/does not match/) });
    } finally {
      await cleanup();
    }
  });
});

// A raw command a client process sends through the HTTP API says whether its act can last, as every command does; one
// that does not is refused here, before anything reaches the client, with the gateway's own code.
describe("Automation Studio execute-client-action", () => {
  const services: AutomationStudioService[] = [];
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
  });

  async function handlerAndClient() {
    const gateway = new ClientGatewayService();
    const automationStudio = new AutomationStudioService({ seedFixture: false });
    services.push(automationStudio);
    const bridge = new AutomationStudioClientGatewayBridge({ gateway, automationStudio, stopDrainMs: 0 });
    const session = gateway.connect();
    await gateway.receive(session.sessionId, { protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, id: "message.hello", type: "client.hello", timestamp: 1, payload: { clientId: "client.http", clientType: "custom", name: "HTTP client" } });
    const pairing = gateway.snapshot().pairings.find((each) => each.requestedBySessionId === session.sessionId)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.gateway" });
    const registered = new Map<string, ProgramApiRegistrationParams>();
    const registry = { register: (registration: ProgramApiRegistrationParams) => registered.set(registration.endpoint, registration) } as unknown as GlobalProgramApiRegistry;
    registerClientGatewayEndpoints({ registry, service: automationStudio, identityAccess: undefined, clientGatewayBridge: bridge, clientGateway: gateway });
    const handler = registered.get(AUTOMATION_STUDIO_ENDPOINTS.executeClientAction)!.handler;
    const call = async (command: unknown) => handler({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.executeClientAction, scope: {}, actor: cacheActor("user.gateway"), payload: { sessionId: session.sessionId, command } });
    const sent = () => gateway.outbound(session.sessionId).filter((message) => message.type === "server.execute_action");
    return { call, sent };
  }

  it.each([["leaves it out", undefined], ["says it as a word", "yes"], ["says it as a number", 1]])("refuses a command that %s, and sends nothing", async (_how, lasting) => {
    const { call, sent } = await handlerAndClient();
    const command = { actionType: "sample.action", ...(lasting === undefined ? {} : { lasting }) };
    await expect(call(command)).rejects.toThrow("client_gateway.lasting_missing");
    expect(sent()).toEqual([]);
  });

  it("sends a command that says it", async () => {
    const { call, sent } = await handlerAndClient();
    void call({ actionType: "sample.action", lasting: false }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent().map((message) => message.payload)).toEqual([expect.objectContaining({ actionType: "sample.action", lasting: false })]);
  });
});
