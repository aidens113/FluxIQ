// Test support for a client that leaves and comes back while a trace is recorded (t1142): one live episode through the
// real gateway and its tap, with a client that reconnects with the token Core gave it, and what Core held for a session
// when the trace claimed it. The client is the test's own: it says what it answers, shows and kept.

import type { ClientGatewayReconcileAnswer } from "@fluxiq/contracts/client-gateway";
import { ClientGatewayService, type ClientGatewayActionCommand, type ClientGatewayActionResult, type ClientGatewayServerMessage } from "../../index.ts";
import type { JsonObject } from "../../../core/index.ts";
import { clientMessage, openTrace, traceScope, waitFor, type OpenTrace } from "../../tests/trace-tap-support.ts";

/** What a client says it shows, as a `client.state_update` payload. */
export type Shown = { metadata?: JsonObject; state: JsonObject };

export type ReconnectingClient = {
  /** Another client, paired on its own (under the same client id unless named), is the one asked from here. */
  another(clientId?: string): Promise<void>;
  /** Core sends the command to the session the client holds, and the client answers it. */
  act(command: ClientGatewayActionCommand, answer?: Omit<ClientGatewayActionResult, "commandId">): Promise<ClientGatewayActionResult>;
  /** Core sends the command and no answer ever comes; `then` runs before the wait for it ends. What the run was told. */
  lost(command: ClientGatewayActionCommand, then: () => Promise<void>): Promise<ClientGatewayActionResult>;
  show(shown: Shown): Promise<void>;
  /** The client's connection ends. */
  leave(): void;
  /** The client is back under a new session, with its token, and shows `shown` when given. */
  comeBack(shown?: Shown): Promise<void>;
};

/** Records one episode; `kept` is what the client says became of a command whose answer was lost. */
export async function recordReconnecting(input: {
  traceId: string;
  domainId?: string;
  start?: Shown;
  drive: (client: ReconnectingClient) => Promise<void>;
  kept?: (commandId: string) => ClientGatewayReconcileAnswer;
}): Promise<OpenTrace> {
  const scope = traceScope();
  const trace = openTrace(input.traceId);
  const gateway = new ClientGatewayService({ commandTimeoutMs: 60, reconcileAnswerMs: 2_000, trace: scope.source });
  const shownOn = new Map<string, Shown>();
  gateway.traceHolders.add((sessionId) => (shownOn.has(sessionId) ? [shownOn.get(sessionId) as unknown as JsonObject] : []));
  const kept = input.kept ?? ((commandId) => ({ commandId, state: "unknown" }));
  const CLIENT = "client.returning";
  let token = "";
  let held = "";
  const connect = async (clientId: string, withToken?: string): Promise<void> => {
    let ready = false;
    const session = gateway.connect({ socket: { send: (raw: string) => {
      const message = JSON.parse(raw) as ClientGatewayServerMessage;
      if (message.type === "server.session_ready") {
        token = message.payload.token;
        ready = true;
      }
      if (message.type === "server.reconcile_command") void gateway.receive(session.sessionId, clientMessage("client.reconcile_result", kept(message.payload.commandId)));
    } } });
    await gateway.receive(session.sessionId, clientMessage("client.hello", {
      clientId, clientType: "custom", name: clientId, metadata: { domainId: input.domainId ?? "example.domain" },
      capabilities: [{ id: "example.reconcile", kind: "action", metadata: { answersReconcile: true } }],
      ...(withToken === undefined ? {} : { token: withToken })
    }));
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === session.sessionId);
    if (pairing) await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: `owner.${session.sessionId}` });
    await waitFor(() => ready);
    held = session.sessionId;
    // As a real client does once it has kept the token it was given.
    await gateway.receive(held, clientMessage("client.credential_received", {}));
  };
  const show = async (shown: Shown): Promise<void> => {
    await gateway.receive(held, clientMessage("client.state_update", shown as Parameters<typeof clientMessage<"client.state_update">>[1]));
    shownOn.set(held, shown);
  };
  await connect(CLIENT);
  if (input.start !== undefined) await show(input.start);
  await input.drive({
    show,
    another: (clientId = CLIENT) => connect(clientId),
    act: async (command, answer = { status: "succeeded" }) => {
      const running = scope.within(trace.recorder, () => gateway.executeAction(held, command));
      await gateway.receive(held, clientMessage("client.action_result", { commandId: running.commandId, ...answer }));
      return running.result;
    },
    lost: async (command, then) => {
      const running = scope.within(trace.recorder, () => gateway.executeAction(held, command));
      await then();
      return running.result;
    },
    leave: () => { gateway.disconnect(held, "socket closed"); },
    comeBack: async (shown) => {
      await connect(CLIENT, token);
      if (shown !== undefined) await show(shown);
    }
  });
  await trace.recorder.close({ terminationReason: "completed", terminationDetail: null });
  await gateway.close();
  return trace;
}
