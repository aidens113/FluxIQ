import { describe, expect, it } from "vitest";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  FluxIQClientGatewayWebSocketClient,
  type ClientGatewayServerMessage,
  type FluxIQWebSocketLike
} from "../index.ts";

describe("FluxIQClientGatewayWebSocketClient", () => {
  it("connects, sends hello, and emits pairing requests", async () => {
    const sockets: FakeWebSocket[] = [];
    const client = new FluxIQClientGatewayWebSocketClient({
      url: "ws://local/client",
      client: { clientId: "extension.test", clientType: "extension", name: "Test extension" },
      WebSocketImpl: class extends FakeWebSocket {
        constructor(url: string) {
          super(url);
          sockets.push(this);
        }
      }
    });
    const pairing: string[] = [];
    let paired!: () => void;
    const pairingReceived = new Promise<void>((resolve) => { paired = resolve; });
    client.on("pairing_required", (event) => {
      pairing.push(event.message.payload.referenceCode ?? "");
      paired();
    });

    await client.connect();
    expect(JSON.parse(sockets[0]!.sent[0] ?? "{}")).toMatchObject({
      type: "client.hello",
      protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
      payload: { clientId: "extension.test", clientType: "extension" }
    });

    sockets[0]!.receive(serverMessage("server.pairing_required", { reason: "Approve in FluxIQ.", referenceCode: "ABCD" }));
    await pairingReceived;
    expect(pairing).toEqual(["ABCD"]);
  });

  it("stores approved tokens and sends typed recording events", async () => {
    const sockets: FakeWebSocket[] = [];
    let storedToken = "";
    const client = new FluxIQClientGatewayWebSocketClient({
      client: { clientId: "domain.client", clientType: "custom", name: "Domain client" },
      WebSocketImpl: class extends FakeWebSocket {
        constructor(url: string) {
          super(url);
          sockets.push(this);
        }
      },
      tokenStorage: {
        read: () => storedToken || undefined,
        write: (token) => {
          storedToken = token;
        }
      },
      idFactory: () => "message.test",
      now: () => 123
    });
    await client.connect();

    async function accept(token: string) {
      await new Promise<void>((resolve) => {
        const off = client.on("session_ready", () => {
          off();
          resolve();
        });
        sockets[0]!.receive(serverMessage("server.session_ready", { sessionId: "session.1", token }, { sessionId: "session.1" }));
      });
    }
    await accept("token.1");
    expect(storedToken).toBe("token.1");
    expect(client.currentSessionId).toBe("session.1");
    await accept("token.2");
    expect(storedToken).toBe("token.2");

    await client.sendRecordingEvent({
      domainId: "example.domain",
      eventType: "counter.changed",
      payload: { value: 7 }
    });
    expect(JSON.parse(sockets[0]!.sent[1] ?? "{}")).toMatchObject({
      id: "message.test",
      type: "client.recording_event",
      sessionId: "session.1",
      payload: { domainId: "example.domain", eventType: "counter.changed", payload: { value: 7 } }
    });
  });

  it("emits server.activity as a typed activity event", async () => {
    const sockets: FakeWebSocket[] = [];
    const client = new FluxIQClientGatewayWebSocketClient({
      client: { clientId: "extension.activity", clientType: "extension", name: "Activity extension" },
      WebSocketImpl: class extends FakeWebSocket {
        constructor(url: string) {
          super(url);
          sockets.push(this);
        }
      }
    });
    const phases: string[] = [];
    const other: string[] = [];
    let active!: () => void;
    const activityReceived = new Promise<void>((resolve) => { active = resolve; });
    client.on("activity", (event) => {
      phases.push(`${event.message.payload.phase}:${event.message.payload.sequence}`);
      active();
    });
    client.on("execute_action", () => {
      other.push("execute_action");
    });
    await client.connect();

    sockets[0]!.receive(serverMessage("server.activity", {
      activityId: "build.1",
      sequence: 4,
      subject: { kind: "build", id: "build.1", projectId: "project.1" },
      phase: "thinking",
      label: "Deciding the next step",
      at: "2026-09-29T00:00:00.000Z"
    }));
    await activityReceived;
    expect(phases).toEqual(["thinking:4"]);
    expect(other).toEqual([]);
  });

});

class FakeWebSocket implements FluxIQWebSocketLike {
  readyState = 0;
  sent: string[] = [];
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(readonly url: string) {
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatch("open", {});
    });
  }

  send(data: string): void {
    if ((JSON.parse(data) as { type?: string }).type !== "client.credential_received") this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.dispatch("close", { code, reason });
  }

  addEventListener(type: "open" | "message" | "close" | "error", listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: "open" | "message" | "close" | "error", listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  receive(message: ClientGatewayServerMessage): void {
    this.dispatch("message", { data: JSON.stringify(message) });
  }

  private dispatch(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function serverMessage<TType extends ClientGatewayServerMessage["type"]>(
  type: TType,
  payload: Extract<ClientGatewayServerMessage, { type: TType }>["payload"],
  options: { sessionId?: string } = {}
): Extract<ClientGatewayServerMessage, { type: TType }> {
  return {
    id: `server.${Math.random().toString(36).slice(2)}`,
    type,
    protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
    timestamp: Date.now(),
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    payload
  } as Extract<ClientGatewayServerMessage, { type: TType }>;
}
