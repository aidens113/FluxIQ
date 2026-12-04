// Drives one environment client over a fake socket: started, paired by token, its session ready.
import { vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { kioskEnvironment, welcomeScreen } from "../../tests/environment-fixture.ts";
import { createEnvironmentClient, type EnvironmentClientOptions } from "../index.ts";

export const TOKEN = "synthetic-paired-token.0";

export async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

export type Lane = { socket(): FakeSocket; screen: { current: EnvironmentView }; performed: unknown[][]; client: ReturnType<typeof createEnvironmentClient>; errors: string[] };

/** Which environment the client is for (the kiosk by default) and the session its gateway names ready (`wire.1` by default). */
export type LaneSetup = { environment?: Environment; sessionId?: string };

export async function ready(over: Partial<EnvironmentClientOptions> = {}, setup: LaneSetup = {}): Promise<Lane> {
  const screen = { current: welcomeScreen };
  const performed: unknown[][] = [];
  const errors: string[] = [];
  const client = createEnvironmentClient(setup.environment ?? kioskEnvironment, {
    connection: { url: "wss://gateway.test/client", credential: { kind: "paired-client", token: TOKEN } },
    clientId: "kiosk-1",
    capture: () => screen.current,
    perform: (...args) => {
      performed.push(args);
      return {};
    },
    onError: (message) => errors.push(message),
    WebSocketImpl: FakeSocket,
    ...over
  });
  const starting = client.start();
  await settle();
  await starting;
  FakeSocket.latest().serverSays("server.session_ready", { sessionId: setup.sessionId ?? "wire.1", token: TOKEN });
  await settle();
  return { socket: () => FakeSocket.latest(), screen, performed, client, errors };
}

export function sentOf(socket: FakeSocket, type: string): Array<{ payload: Record<string, unknown> }> {
  return socket.sent.filter((message) => message.type === type) as unknown as Array<{ payload: Record<string, unknown> }>;
}

/** A command as Core sends it: whether its act can last is Core's to say, not here by default. */
export function command(socket: FakeSocket, commandId: string, actionType: string, parameters?: JsonObject, lasting = false): void {
  socket.serverSays("server.execute_action", { commandId, actionType, lasting, ...(parameters === undefined ? {} : { parameters }) });
}

/**
 * A server message whose envelope names the session it came on, as Core sends
 * it. The fake socket's own `serverSays` names none; this one reaches the
 * socket's listeners the same way an arriving message does.
 */
export function serverSaysOn(socket: FakeSocket, sessionId: string, type: string, payload: Record<string, unknown>): void {
  const message = { id: `server-message.on.${sessionId}.${type}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), sessionId, payload };
  (socket as unknown as { dispatch(type: string, event: unknown): void }).dispatch("message", { data: JSON.stringify(message) });
}
