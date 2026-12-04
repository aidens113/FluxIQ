import { describe, expect, it, vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage, type ClientGatewayTrustedClient, type ClientGatewayTrustedClientStore } from "../index.ts";
import { COMMAND_ANSWER_MARGIN_MS } from "../service/index.ts";

describe("ClientGatewayService", () => {
  it("does not finish closing while the trusted clients' first read still holds the store", async () => {
    let finishRead!: () => void;
    const reading = new Promise<void>((resolve) => { finishRead = resolve; });
    const store: ClientGatewayTrustedClientStore = {
      load: async () => {
        await reading;
        return [];
      },
      save: async () => undefined
    };
    const gateway = new ClientGatewayService({ trustedClientStore: store });
    let closed = false;
    const closing = gateway.close().then(() => { closed = true; });
    await new Promise((resolve) => setImmediate(resolve));
    expect(closed).toBe(false);
    finishRead();
    await closing;
    expect(closed).toBe(true);
  });

  it("closes after a first read that failed, which is ready()'s to report", async () => {
    const failure = new Error("store unreadable");
    const gateway = new ClientGatewayService({ trustedClientStore: { load: async () => { throw failure; }, save: async () => undefined } });
    await expect(gateway.close()).resolves.toBeUndefined();
    await expect(gateway.ready()).rejects.toBe(failure);
  });

  it("returns bounded stable summary pages without exposing full snapshots", async () => {
    const gateway = new ClientGatewayService();
    for (let index = 0; index < 125; index += 1) {
      const session = gateway.connect();
      await gateway.receive(session.sessionId, clientMessage("client.hello", { clientId: `client-${String(index).padStart(4, "0")}`, clientType: "extension", name: `Client ${String(index).padStart(4, "0")}` }));
    }
    const first = gateway.listSummaryItems({ kind: "sessions", limit: 50 });
    const second = gateway.listSummaryItems({ kind: "sessions", limit: 50, afterId: first.lastId });
    const third = gateway.listSummaryItems({ kind: "sessions", limit: 50, afterId: second.lastId });
    expect(first).toMatchObject({ total: 125, limit: 50, hasMore: true });
    expect(first.items).toHaveLength(50);
    expect(second.items).toHaveLength(50);
    expect(third).toMatchObject({ items: expect.any(Array), hasMore: false });
    expect(third.items).toHaveLength(25);
    expect(new Set([...first.items, ...second.items, ...third.items].map((item) => "sessionId" in item ? item.sessionId : "")).size).toBe(125);
    expect(gateway.listSummaryItems({ kind: "sessions", search: "client 0124", limit: 10 })).toMatchObject({ total: 1, items: [expect.objectContaining({ clientId: "client-0124" })] });
    expect(gateway.summary()).toMatchObject({ counts: { sessions: 125, pairings: 125, trustedClients: 0 } });
  });

  it("pairs a websocket-capable client and queues session messages", async () => {
    const gateway = new ClientGatewayService();
    const session = gateway.connect();
    await gateway.receive(session.sessionId, clientMessage("client.hello", {
      clientId: "extension.local",
      clientType: "extension",
      name: "Local recorder",
      capabilities: [{ id: "sample.record", kind: "recording", actionTypes: ["sample.action"] }]
    }));
    expect(gateway.snapshot().sessions[0]?.status).toBe("pairing_required");

    const pairing = gateway.snapshot().pairings[0];
    await gateway.approvePairing(pairing?.pairingCode ?? "", { approvedByUserId: "user.test" });

    const readySession = gateway.snapshot().sessions[0];
    expect(readySession?.status).toBe("ready");
    expect(gateway.outbound(session.sessionId).some((message) => message.type === "server.session_ready")).toBe(true);
  });

  it("creates a pending pairing request when an unpaired client says hello", async () => {
    const gateway = new ClientGatewayService();
    const session = gateway.connect();
    await gateway.receive(session.sessionId, clientMessage("client.hello", {
      clientId: "extension.request",
      clientType: "extension",
      name: "Extension Connect Button"
    }));

    const snapshot = gateway.snapshot();
    const pairing = snapshot.pairings[0];
    expect(pairing).toMatchObject({
      requestedBySessionId: session.sessionId,
      requestedByClientId: "extension.request",
      requestedByClientName: "Extension Connect Button"
    });
    expect(pairing?.pairingCode).toMatch(/^\d{6}$/);
    expect(gateway.outbound(session.sessionId).find((message) => message.type === "server.pairing_required")?.payload.referenceCode).toBe(pairing?.referenceCode);
  });

  it("approves pending pairing requests from the web panel", async () => {
    const gateway = new ClientGatewayService();
    const session = gateway.connect();
    await gateway.receive(session.sessionId, clientMessage("client.hello", {
      clientId: "extension.approve",
      clientType: "extension",
      name: "Approve Test"
    }));
    const pairingCode = gateway.snapshot().pairings[0]?.pairingCode ?? "";

    const approved = await gateway.approvePairing(pairingCode, { approvedByUserId: "user.approver" });

    expect(approved?.status).toBe("ready");
    expect(gateway.outbound(session.sessionId).some((message) => message.type === "server.session_ready")).toBe(true);
  });

  it("dismisses pending pairing requests", async () => {
    const gateway = new ClientGatewayService();
    const session = gateway.connect();
    await gateway.receive(session.sessionId, clientMessage("client.hello", {
      clientId: "extension.dismiss",
      clientType: "extension",
      name: "Dismiss Test"
    }));
    const pairingCode = gateway.snapshot().pairings[0]?.pairingCode;

    expect(pairingCode).toBeTruthy();
    expect(gateway.dismissPairing(pairingCode ?? "")).toBe(true);
    expect(gateway.snapshot().pairings).toHaveLength(0);
  });

  it("authorizes active paired session tokens", async () => {
    const gateway = new ClientGatewayService();
    const session = gateway.connect();
    await gateway.receive(session.sessionId, clientMessage("client.hello", {
      clientId: "extension.authorized",
      clientType: "extension",
      name: "Authorized Test"
    }));
    const pairingCode = gateway.snapshot().pairings[0]?.pairingCode ?? "";
    await gateway.approvePairing(pairingCode, { approvedByUserId: "user.authorizer" });
    const readyMessage = [...gateway.outbound(session.sessionId)].reverse().find((message) => message.type === "server.session_ready");
    const token = readyMessage?.type === "server.session_ready" ? readyMessage.payload.token : undefined;

    expect((await gateway.authorizeToken(token))?.clientId).toBe("extension.authorized");
    expect(await gateway.authorizeToken("missing-token")).toBeNull();
  });

  it("correlates execute_action commands with client action results", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1000 });
    const session = gateway.connect();
    await gateway.receive(session.sessionId, clientMessage("client.hello", { clientId: "worker.1", clientType: "worker", name: "Worker" }));
    const pairing = gateway.snapshot().pairings[0];
    await gateway.approvePairing(pairing?.pairingCode ?? "", { approvedByUserId: "user.worker" });

    const response = gateway.executeAction(session.sessionId, { lasting: true, actionType: "click", parameters: { selector: "#save" } });
    await gateway.receive(session.sessionId, clientMessage("client.action_result", {
      commandId: response.commandId,
      status: "succeeded",
      message: "clicked"
    }));

    await expect(response.result).resolves.toMatchObject({ commandId: response.commandId, status: "succeeded" });
  });

  it("does not let another ready session settle or publish a pending command's result", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 100 });
    const owner = await pairClient(gateway, "extension.owner", "user.shared");
    const other = await pairClient(gateway, "extension.other", "user.shared");
    expect(gateway.snapshot().sessions.filter((session) => session.status === "ready")).toHaveLength(2);
    const events: { sessionId: string; message: ClientGatewayClientMessage }[] = [];
    const unsubscribe = gateway.onEvent((event) => {
      if (event.type === "client.action_result") events.push({ sessionId: event.session.sessionId, message: event.message });
    });
    vi.useFakeTimers();
    try {
      const response = gateway.executeAction(owner.sessionId, { lasting: true, actionType: "example.action" });
      const tracked = settledValue(response.result);
      expect(gateway.outbound(owner.sessionId)).toContainEqual(response.message);
      expect(gateway.outbound(other.sessionId)).not.toContainEqual(response.message);
      await gateway.receive(other.sessionId, clientMessage("client.action_result", {
        commandId: response.commandId, status: "succeeded", message: "counterfeit"
      }));
      await vi.advanceTimersByTimeAsync(0);
      expect(tracked.value).toBeUndefined();
      expect(events).toEqual([]);
      await vi.advanceTimersByTimeAsync(99);
      expect(tracked.value).toBeUndefined();
      const authentic = { commandId: response.commandId, status: "succeeded", message: "authentic", payload: { owner: true } } as const;
      await gateway.receive(owner.sessionId, clientMessage("client.action_result", authentic));
      await expect(response.result).resolves.toEqual(authentic);
      expect(events).toEqual([{ sessionId: owner.sessionId, message: expect.objectContaining({ payload: authentic }) }]);
      await vi.advanceTimersByTimeAsync(101);
      expect(tracked.value).toEqual(authentic);
      expect(events).toHaveLength(1);
    } finally {
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
      unsubscribe();
    }
  });

  it("keeps the original command timeout when another ready session sends its result", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 100 });
    const owner = await pairClient(gateway, "extension.timeout-owner", "user.shared");
    const other = await pairClient(gateway, "extension.timeout-other", "user.shared");
    vi.useFakeTimers();
    try {
      const response = gateway.executeAction(owner.sessionId, { lasting: true, actionType: "example.action" });
      const tracked = settledValue(response.result);
      await vi.advanceTimersByTimeAsync(50);
      await gateway.receive(other.sessionId, clientMessage("client.action_result", {
        commandId: response.commandId, status: "succeeded", message: "counterfeit"
      }));
      await vi.advanceTimersByTimeAsync(49);
      expect(tracked.value).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await expect(response.result).resolves.toEqual({ commandId: response.commandId, status: "timed_out", message: "Client action timed out after 100ms.", failure: { category: "ambiguous_or_unknown", code: "client_gateway.answer_lost", retryable: false, stage: "execution", effect: "ambiguous" } });
    } finally {
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
    }
  });

  it("preserves unbound unknown and late action-result event compatibility", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 100 });
    const owner = await pairClient(gateway, "extension.late-owner", "user.shared");
    const other = await pairClient(gateway, "extension.late-other", "user.shared");
    const ids: string[] = [];
    const unsubscribe = gateway.onEvent((event) => {
      if (event.type === "client.action_result") ids.push(event.message.payload.commandId);
    });
    vi.useFakeTimers();
    try {
      await gateway.receive(other.sessionId, clientMessage("client.action_result", { commandId: "unknown-command", status: "succeeded" }));
      const response = gateway.executeAction(owner.sessionId, { lasting: true, actionType: "example.action" });
      await vi.advanceTimersByTimeAsync(100);
      await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
      await gateway.receive(other.sessionId, clientMessage("client.action_result", { commandId: response.commandId, status: "succeeded", message: "late-unbound" }));
      expect(ids).toEqual(["unknown-command", response.commandId]);
      await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
    } finally {
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
      unsubscribe();
    }
  });

  it("sends a command's timeout unchanged, and reads the client's own timed-out answer within the answer margin as a lost one", async () => {
    const gateway = new ClientGatewayService();
    const client = await pairClient(gateway, "extension.late", "user.late");
    const failure = { category: "timeout", code: "example.action.timeout", retryable: true } as const;

    const response = gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.wait", timeoutMs: 20 });
    expect(response.message).toMatchObject({ type: "server.execute_action", payload: { commandId: response.commandId, timeoutMs: 20 } });
    await new Promise((resolve) => setTimeout(resolve, 20 + 250));
    await gateway.receive(client.sessionId, clientMessage("client.action_result", { commandId: response.commandId, status: "timed_out", message: "Gave up after its own 20ms.", failure }));

    await expect(response.result).resolves.toMatchObject({ commandId: response.commandId, status: "unknown", message: "Gave up after its own 20ms.", failure: { category: "ambiguous_or_unknown", code: failure.code, retryable: false, effect: "ambiguous" } });
  });

  it("gives a silent client a sent timeout plus the 3,000 ms answer margin, and a command sent without one the configured default", async () => {
    expect(COMMAND_ANSWER_MARGIN_MS).toBe(3_000);
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1_000 });
    const client = await pairClient(gateway, "extension.silent", "user.silent");
    vi.useFakeTimers();
    try {
      const timed = settledValue(gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.wait", timeoutMs: 20 }).result);
      const untimed = settledValue(gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.wait" }).result);

      await vi.advanceTimersByTimeAsync(999);
      expect(untimed.value, "a command with no timeout still waits the configured default").toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(untimed.value).toMatchObject({ status: "timed_out", message: "Client action timed out after 1000ms." });

      await vi.advanceTimersByTimeAsync(20 + COMMAND_ANSWER_MARGIN_MS - 1 - 1_000);
      expect(timed.value, "the gateway is still waiting inside the answer margin").toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(timed.value).toMatchObject({ status: "timed_out", message: `Client action timed out after ${20 + COMMAND_ANSWER_MARGIN_MS}ms.` });
      expect(timed.value).toMatchObject({ failure: { category: "ambiguous_or_unknown", code: "client_gateway.answer_lost", retryable: false, stage: "execution", effect: "ambiguous" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconnects across transient sessions and rotates one-use credentials", async () => {
    const tokens = ["pair-token", "rotated-token"];
    const gateway = new ClientGatewayService({ createToken: () => tokens.shift() ?? "unexpected-token" });
    const first = await pairClient(gateway, "extension.reconnect", "user.alpha");
    gateway.disconnect(first.sessionId);

    const second = gateway.connect();
    await gateway.receive(second.sessionId, clientMessage("client.hello", {
      clientId: "extension.reconnect",
      clientType: "extension",
      token: first.token
    }));

    const rotated = readyToken(gateway, second.sessionId);
    expect(rotated).toContain("rotated-token");
    expect(gateway.snapshot().sessions.find((session) => session.sessionId === second.sessionId)).toMatchObject({
      status: "ready",
      operatorUserId: "user.alpha",
      trustedClientId: first.trustedClientId
    });
    expect((await gateway.authorizeToken(rotated))?.sessionId).toBe(second.sessionId);
    // Its use confirms it, and the one before is refused from here on.
    expect(await gateway.authorizeToken(first.token)).toBeNull();
  });

  it("restores trusted clients after restart without persisting raw credentials", async () => {
    const store = new MemoryTrustedClientStore();
    const firstGateway = new ClientGatewayService({ trustedClientStore: store, createToken: () => "restart-token" });
    const paired = await pairClient(firstGateway, "extension.restart", "user.restart");
    firstGateway.disconnect(paired.sessionId);

    expect(JSON.stringify(store.clients)).not.toContain("restart-token");
    const restartedGateway = new ClientGatewayService({ trustedClientStore: store, createToken: () => "restart-rotated" });
    const reconnected = restartedGateway.connect();
    await restartedGateway.receive(reconnected.sessionId, clientMessage("client.hello", {
      clientId: "extension.restart",
      clientType: "extension",
      token: paired.token
    }));

    expect(readyToken(restartedGateway, reconnected.sessionId)).toContain("restart-rotated");
    expect(restartedGateway.snapshot().trustedClients[0]).toMatchObject({ approvedByUserId: "user.restart", status: "active" });
    expect(restartedGateway.snapshot().trustedClients[0]).not.toHaveProperty("tokenHash");
  });

  it("requires pairing for expired and client-mismatched credentials, and tells a revoked one it was revoked instead", async () => {
    let now = 1_000;
    const tokens = ["expiry-token", "mismatch-token", "revoked-token"];
    const gateway = new ClientGatewayService({ now: () => now, trustedClientTtlMs: 100, createToken: () => tokens.shift() ?? "unused" });
    const expired = await pairClient(gateway, "extension.expired", "user.expired");
    gateway.disconnect(expired.sessionId);
    now = 1_101;
    const expiredReconnect = gateway.connect();
    await gateway.receive(expiredReconnect.sessionId, clientMessage("client.hello", { clientId: "extension.expired", clientType: "extension", token: expired.token }));
    expect(gateway.snapshot().sessions.find((session) => session.sessionId === expiredReconnect.sessionId)?.status).toBe("pairing_required");

    now = 2_000;
    const mismatch = await pairClient(gateway, "extension.original", "user.original");
    gateway.disconnect(mismatch.sessionId);
    const mismatchedReconnect = gateway.connect();
    await gateway.receive(mismatchedReconnect.sessionId, clientMessage("client.hello", { clientId: "extension.impostor", clientType: "extension", token: mismatch.token }));
    expect(gateway.snapshot().sessions.find((session) => session.sessionId === mismatchedReconnect.sessionId)?.status).toBe("pairing_required");

    const revoked = await pairClient(gateway, "extension.revoked", "user.revoker");
    expect(await gateway.revokeTrustedClient(revoked.trustedClientId, "test revocation")).toBe(true);
    expect(gateway.snapshot().sessions.find((session) => session.sessionId === revoked.sessionId)?.status).toBe("disconnected");
    const revokedReconnect = gateway.connect();
    await gateway.receive(revokedReconnect.sessionId, clientMessage("client.hello", { clientId: "extension.revoked", clientType: "extension", token: revoked.token }));
    // Revoked by a person: told so and closed, never offered pairing (`revoked-credential.test.ts`).
    expect(gateway.outbound(revokedReconnect.sessionId).map((message) => message.type)).toEqual(["server.revoked", "server.disconnect"]);
    expect(gateway.snapshot().sessions.find((session) => session.sessionId === revokedReconnect.sessionId)?.status).toBe("disconnected");
  });

  it("keeps the recording a start opened while a client Stop was being handled as the session's active recording", async () => {
    const gateway = new ClientGatewayService();
    const client = await pairClient(gateway, "extension.restart", "user.restart");
    const activeRecordingId = () => gateway.snapshot().sessions.find((session) => session.sessionId === client.sessionId)?.activeRecordingId;
    await gateway.startRecording(client.sessionId, { recordingId: "recording.first" });
    // A host that opens the next recording while it is still closing this one, as the Automation Studio bridge can.
    let restart = true;
    gateway.onEvent(async (event) => {
      if (event.type !== "client.stop_recording" || !restart) return;
      restart = false;
      await gateway.startRecording(client.sessionId, { recordingId: "recording.next" });
    });

    await gateway.receive(client.sessionId, clientMessage("client.stop_recording", { recordingId: "recording.first" }));
    expect(activeRecordingId()).toBe("recording.next");

    await gateway.receive(client.sessionId, clientMessage("client.stop_recording", { recordingId: "recording.next" }));
    expect(activeRecordingId()).toBeNull();
  });
});

/** What a promise has settled to so far, read without awaiting it. */
function settledValue<T>(promise: Promise<T>): { value: T | undefined } {
  const tracked: { value: T | undefined } = { value: undefined };
  void promise.then((value) => { tracked.value = value; });
  return tracked;
}

async function pairClient(gateway: ClientGatewayService, clientId: string, approvedByUserId: string) {
  const session = gateway.connect();
  await gateway.receive(session.sessionId, clientMessage("client.hello", { clientId, clientType: "extension", name: clientId }));
  await gateway.approvePairing(gateway.snapshot().pairings.find((pairing) => pairing.requestedBySessionId === session.sessionId)?.pairingCode ?? "", { approvedByUserId });
  return {
    sessionId: session.sessionId,
    token: readyToken(gateway, session.sessionId),
    trustedClientId: gateway.snapshot().sessions.find((item) => item.sessionId === session.sessionId)?.trustedClientId ?? ""
  };
}

function readyToken(gateway: ClientGatewayService, sessionId: string): string {
  const message = [...gateway.outbound(sessionId)].reverse().find((item) => item.type === "server.session_ready");
  if (!message || message.type !== "server.session_ready") throw new Error("Expected a ready token.");
  return message.payload.token;
}

class MemoryTrustedClientStore implements ClientGatewayTrustedClientStore {
  clients: ClientGatewayTrustedClient[] = [];

  async load(): Promise<ClientGatewayTrustedClient[]> {
    return structuredClone(this.clients);
  }

  async save(clients: ClientGatewayTrustedClient[]): Promise<void> {
    this.clients = structuredClone(clients);
  }
}

function clientMessage<TType extends ClientGatewayClientMessage["type"]>(
  type: TType,
  payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]
): Extract<ClientGatewayClientMessage, { type: TType }> {
  return {
    id: `message.${Math.random().toString(36).slice(2)}`,
    type,
    protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
    timestamp: Date.now(),
    payload
  } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
