// An in-memory kiosk client behind the environment's client port: one ready
// session, the views and recorded acts it sends, and every command it receives,
// answered by the test's own rule. It can leave and come back as the same client
// on a new session (`comeBack`), as a client whose connection dropped does.

import type { ClientGatewayActionCommand, ClientGatewayActionResult, ClientGatewayEvent, ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import type { EnvironmentClientPort } from "../client/index.ts";

export type FakeKioskClient = EnvironmentClientPort & {
  commands: ClientGatewayActionCommand[];
  sendView(view: EnvironmentView): void;
  sendRecorded(eventType: string, payload: JsonObject): void;
  /** Its session disconnects, and it is ready again on a new one, as the same client. */
  comeBack(): void;
  answer: (command: ClientGatewayActionCommand) => Omit<ClientGatewayActionResult, "commandId">;
};

const SESSION: ClientGatewaySession = { sessionId: "session.kiosk", clientId: "client.kiosk", clientType: "custom", name: "Kiosk", status: "ready", connectedAt: 1, lastSeenAt: 1, capabilities: [] };

export function fakeKioskClient(domainId = "kiosk"): FakeKioskClient {
  const handlers = new Set<(event: ClientGatewayEvent) => void>();
  let message = 0;
  let session = SESSION;
  let sessions = 1;
  const emit = (event: ClientGatewayEvent): void => {
    for (const handler of handlers) handler(event);
  };
  const client: FakeKioskClient = {
    commands: [],
    answer: () => ({ status: "succeeded" }),
    sessions: () => [session],
    onEvent: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    async execute(_sessionId, command) {
      client.commands.push(structuredClone(command));
      return { status: "answered", result: { commandId: `command.${client.commands.length}`, ...client.answer(command) } };
    },
    sendView(view) {
      message += 1;
      const state: JsonObject = { view: view as unknown as JsonObject };
      emit({ type: "client.state_update", session, message: { id: `message.${message}`, type: "client.state_update", protocolVersion: "1", timestamp: message, payload: { state, metadata: { domainId, inputId: `${domainId}.view` } } } });
    },
    sendRecorded(eventType, payload) {
      message += 1;
      emit({ type: "client.recording_event", session, message: { id: `message.${message}`, type: "client.recording_event", protocolVersion: "1", timestamp: message, payload: { domainId, eventType, payload } } });
    },
    comeBack() {
      emit({ type: "session.disconnected", session: { ...session, status: "disconnected" } } as ClientGatewayEvent);
      sessions += 1;
      session = { ...SESSION, sessionId: `${SESSION.sessionId}.${sessions}` };
    }
  };
  return client;
}
