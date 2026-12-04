import type { ClientGatewayClientMessage, ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import { isStackExhausted, jsonCopy } from "@fluxiq/contracts/core";
import type { ClientGatewayAuditLog } from "./audit-log.ts";
import type { ClientGatewayCommands } from "./commands.ts";
import type { ClientGatewayEventBus } from "./event-bus.ts";
import type { ClientGatewayFacadePorts } from "./facade-ports.ts";
import type { ClientGatewayLifecycle } from "./lifecycle.ts";
import type { ClientGatewayPairingFlow } from "./pairing-flow.ts";
import type { ClientGatewayProjectFocus } from "./project-focus/index.ts";
import { clientGatewayProtocolVersionVerdict } from "./protocol-version.ts";
import { CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS, readClientGatewayActionResult } from "./action-result-reading.ts";
import { clientGatewayMessageWithoutSecrets } from "./inbound-secrets/index.ts";
import type { ClientGatewaySessionRegistry } from "./sessions.ts";
import type { ClientGatewayTransport } from "./transport.ts";
import { ClientGatewayTraceDeliveryCollector, withoutClientGatewayTraceMetadata, type ClientGatewayTraceInboundCapture, type ClientGatewayTraceTap } from "./trace-tap/index.ts";

type InboundCollaborators = {
  sessions: ClientGatewaySessionRegistry;
  transport: ClientGatewayTransport;
  events: ClientGatewayEventBus;
  lifecycle: ClientGatewayLifecycle;
  pairingFlow: ClientGatewayPairingFlow;
  commands: ClientGatewayCommands;
  projectFocus: ClientGatewayProjectFocus;
  audit: ClientGatewayAuditLog;
  trace: ClientGatewayTraceTap;
  // Disconnecting a refused session is a public service method, so it goes through the facade (./facade-ports.ts).
  facade: ClientGatewayFacadePorts;
};

/**
 * The one entry point for messages arriving from a client. Handshake and
 * pairing messages are answered before the session is ready; everything else is
 * refused until it is, then republished as a gateway event.
 */
export class ClientGatewayInbound {
  private readonly sessions: ClientGatewaySessionRegistry;
  private readonly transport: ClientGatewayTransport;
  private readonly events: ClientGatewayEventBus;
  private readonly lifecycle: ClientGatewayLifecycle;
  private readonly pairingFlow: ClientGatewayPairingFlow;
  private readonly commands: ClientGatewayCommands;
  private readonly projectFocus: ClientGatewayProjectFocus;
  private readonly audit: ClientGatewayAuditLog;
  private readonly trace: ClientGatewayTraceTap;
  private readonly facade: ClientGatewayFacadePorts;

  constructor(collaborators: InboundCollaborators) {
    this.sessions = collaborators.sessions;
    this.transport = collaborators.transport;
    this.events = collaborators.events;
    this.lifecycle = collaborators.lifecycle;
    this.pairingFlow = collaborators.pairingFlow;
    this.commands = collaborators.commands;
    this.projectFocus = collaborators.projectFocus;
    this.audit = collaborators.audit;
    this.trace = collaborators.trace;
    this.facade = collaborators.facade;
  }

  /**
   * Raw text from a client's socket. Under a trace that claims the session, or
   * the command a result answers, the text is recorded as received -- after it
   * parsed, before anything awaits -- and then what became of it
   * (`./trace-tap/`). Private capture traffic bypasses tracing. Unparseable
   * input throws a source-free error because it cannot be classified safely.
   *
   * A message holding an environment node's secret value has the value
   * dropped first (names kept), and the client's own words that repeat it
   * screened before that (`./inbound-secrets/`), so neither the trace nor
   * anything past this door ever holds one, from any client. Such a message is
   * recorded as the JSON text of what Core handled, which is everything a
   * replay needs: nothing in Core reads a secret value.
   */
  async receiveRaw(sessionId: string, rawMessage: string): Promise<void> {
    let parsed: ClientGatewayClientMessage;
    try {
      parsed = JSON.parse(rawMessage) as ClientGatewayClientMessage;
    } catch (unread) {
      const error = new Error("Invalid protocol message.");
      this.trace.parseFailed(sessionId, "[unparseable protocol message]", error);
      if (!isStackExhausted(unread)) throw error;
      await this.refuseTooDeep(sessionId, undefined);
      return;
    }
    const screened = clientGatewayMessageWithoutSecrets(parsed);
    if (screened !== parsed) {
      await this.receive(sessionId, screened);
      return;
    }
    await this.deliver(sessionId, parsed, parsed.type === "client.dataset_capture" ? undefined : this.trace.inboundText(sessionId, rawMessage, parsed));
  }

  /** A message handed over in process: its secret values dropped and its words screened for them, recorded under a trace as its JSON text at entry, then handled as raw text is. */
  async receive(sessionId: string, received: ClientGatewayClientMessage): Promise<void> {
    const message = clientGatewayMessageWithoutSecrets(received);
    await this.deliver(sessionId, message, message.type === "client.dataset_capture" ? undefined : this.trace.inboundMessage(sessionId, message));
  }

  private async deliver(sessionId: string, message: ClientGatewayClientMessage, capture: ClientGatewayTraceInboundCapture | undefined): Promise<void> {
    if (capture === undefined) {
      try {
        await this.handle(sessionId, message);
      } catch (error) {
        if (!isStackExhausted(error)) throw error;
        await this.refuseTooDeep(sessionId, message);
      }
      return;
    }
    // What Core delivers for a traced message is digested where it is delivered (P3).
    const delivery = new ClientGatewayTraceDeliveryCollector();
    let disposition: string;
    try {
      disposition = await this.handle(sessionId, message, delivery);
    } catch (error) {
      if (isStackExhausted(error)) {
        this.trace.disposition(capture, { disposition: "too_deep", error: null, delivered: delivery.read() });
        await this.refuseTooDeep(sessionId, message);
        return;
      }
      // The socket host answers this failure with `gateway.receive_failed` carrying the same message.
      this.trace.disposition(capture, { disposition: "receive_failed", error: error instanceof Error ? error.message : String(error), delivered: delivery.read() });
      throw error;
    }
    this.trace.disposition(capture, { disposition, error: null, delivered: delivery.read() });
  }

  /**
   * A message that nests deeper than what handles it can follow: refused to its client in plain words, and the gateway
   * goes on. A command it was the answer of is unanswered, read by whether its act can last as any lost answer is: it
   * is never read as having done nothing because its answer could not be.
   */
  private async refuseTooDeep(sessionId: string, message: ClientGatewayClientMessage | undefined): Promise<void> {
    const commandId = message?.type === "client.action_result" ? message.payload?.commandId : undefined;
    const unanswered = typeof commandId === "string" && this.commands.awaitsAnswerFrom(commandId, sessionId);
    this.audit.record("message.too_deep", "A client's message nests deeper than can be handled; it was refused.", { sessionId, ...(unanswered ? { commandId } : {}) });
    if (unanswered) await this.commands.settle(sessionId, readClientGatewayActionResult({ commandId, status: CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS }, this.commands.lastingOf(commandId)));
    await this.transport.send(sessionId, this.transport.message("server.error", { code: "gateway.message_too_deep", message: "The message nests deeper than the gateway can handle, so it was refused." }, this.sessions.require(sessionId)));
  }

  /**
   * Handles one client message and says what became of it: the disposition a
   * trace records. `delivery`, under a trace, hears what Core delivered.
   */
  private async handle(sessionId: string, received: ClientGatewayClientMessage, delivery?: ClientGatewayTraceDeliveryCollector): Promise<string> {
    // A client's trace references never reach a settle, an event or anything past them (D14).
    const message = withoutClientGatewayTraceMetadata(received);
    const session = this.sessions.require(sessionId);
    this.sessions.touch(session);
    if (message.type === "client.hello") {
      if (!await this.admitProtocolVersion(sessionId, message.protocolVersion)) return "protocol_version_refused";
      await this.lifecycle.handleHello(sessionId, message.payload);
      return "hello_handled";
    }
    if (message.type === "client.pairing_submit") {
      await this.pairingFlow.rejectClientSubmission(sessionId, message.payload.pairingCode);
      return "pairing_submit_rejected";
    }
    if (session.status !== "ready") {
      await this.transport.send(sessionId, this.transport.message("server.pairing_required", { reason: "Session must pair before sending client data." }, session));
      return "pairing_required";
    }
    if (message.type === "client.capabilities") {
      session.capabilities = message.payload.capabilities;
      return "accepted";
    }
    if (message.type === "client.dataset_capture") {
      const ack = await this.commands.captures.handle(sessionId, session.clientId, message.payload);
      await this.transport.send(sessionId, this.transport.message("server.dataset_capture_ack", ack, session));
      return ack.ok ? "capture_acknowledged" : "capture_refused";
    }
    if (message.type === "client.credential_received") {
      await this.lifecycle.credentialReceived(session);
      return "credential_confirmed";
    }
    if (message.type === "client.focus_project") {
      // The project its person is working in now: decided, then answered `server.project_focused` or a typed refusal.
      return await this.projectFocus.answer(session, message);
    }
    if (message.type === "client.forget_pairing") {
      // The person pressed Forget in this browser: its trust ends here, and what its credential kept with it.
      if (session.trustedClientId) await this.facade.revokeTrustedClient(session.trustedClientId, "forgotten by its person", null);
      return "pairing_forgotten";
    }
    if (message.type === "client.state_update") {
      session.stateUpdate = message.payload;
      await this.emit(delivery, { type: "client.state_update", session: this.sessions.toPublic(session), message });
      return "accepted";
    }
    if (message.type === "client.start_recording") {
      await this.emit(delivery, { type: "client.start_recording", session: this.sessions.toPublic(session), message });
      return "accepted";
    }
    if (message.type === "client.stop_recording") {
      await this.emit(delivery, { type: "client.stop_recording", session: this.sessions.toPublic(session), message });
      // Only the recording this Stop stopped: a start acknowledged while it was handled keeps its id.
      if (session.activeRecordingId === message.payload.recordingId) session.activeRecordingId = null;
      return "accepted";
    }
    if (message.type === "client.recording_entry") {
      await this.emit(delivery, { type: "client.recording_entry", session: this.sessions.toPublic(session), message });
      return "accepted";
    }
    if (message.type === "client.recording_event") {
      await this.emit(delivery, { type: "client.recording_event", session: this.sessions.toPublic(session), message });
      return "accepted";
    }
    if (message.type === "client.snapshot") {
      await this.emit(delivery, { type: "client.snapshot", session: this.sessions.toPublic(session), message });
      return "accepted";
    }
    if (message.type === "client.action_result") {
      // A client's `interrupted` is read into Core's own status here, before
      // anything waits on it, so no caller or listener meets it.
      const reading = readClientGatewayActionResult(this.commands.isDurableCommand(message.payload?.commandId) ? jsonCopy(message.payload) : message.payload, this.commands.lastingOf(message.payload?.commandId));
      const eventSession = this.sessions.toPublic(session);
      let verified: typeof reading.result | undefined;
      const disposition = await this.commands.settle(sessionId, reading, (result) => {
        verified = result;
        delivery?.heardResult(result);
      });
      if (disposition === "wrong_session" || disposition === "suppressed") return disposition;
      const eventResult = verified ?? { ...reading.result };
      if (!verified && eventResult.payload?.datasetCaptures !== undefined) {
        eventResult.payload = { ...eventResult.payload };
        delete eventResult.payload.datasetCaptures;
      }
      const eventMessage = { ...message, payload: eventResult };
      // Still published as a diagnostic, late or unknown alike: no listener of this event applies an outcome.
      await this.emit(delivery, { type: "client.action_result", session: eventSession, message: eventMessage });
      return disposition;
    }
    if (message.type === "client.action_progress") {
      // Display only (t1099): told to the command's dispatcher when Core still awaits that command from this session, else dropped without a word.
      return this.commands.relayProgress(sessionId, message.payload);
    }
    if (message.type === "client.reconcile_result") {
      // An answer to Core's own question about a command (C8, B3). It settles
      // only the question; an answer nobody asked for is dropped and audited.
      if (this.commands.answerReconcile(sessionId, message.payload)) return "reconcile_answered";
      this.audit.record("command.reconcile_unasked", "A reconcile answer arrived that no open question was waiting for; it was ignored.", { sessionId });
      return "reconcile_unasked";
    }
    if (message.type === "client.commands_forgotten") {
      // The client applied a retirement or a declaration: bookkeeping nothing
      // answers, read all or nothing, so Core may forget what it kept of the
      // closed commands that covered (`./command-history.ts`).
      if (this.commands.forgotten(sessionId, message.payload)) return "commands_forgotten";
      this.audit.record("command.forgotten_refused", "An acknowledgement of forgotten commands did not read, or named another session or client; nothing was forgotten.", { sessionId });
      return "commands_forgotten_refused";
    }
    if (message.type !== "client.error") return "ignored";
    await this.emit(delivery, { type: "client.error", session: this.sessions.toPublic(session), message });
    return "accepted";
  }

  /** Emits `event` to the gateway's listeners; under a trace, its digest is taken first. */
  private async emit(delivery: ClientGatewayTraceDeliveryCollector | undefined, event: Extract<ClientGatewayEvent, { message: unknown }>): Promise<void> {
    delivery?.heardEvent(event.type, event.message);
    await this.events.emit(event);
  }

  /**
   * A hello under another major protocol version is refused before it can
   * pair: the client is told why and the session is closed. A hello with no
   * version is let through with a recorded warning, because a client built
   * before the version was checked may send none (C10).
   */
  private async admitProtocolVersion(sessionId: string, protocolVersion: unknown): Promise<boolean> {
    const session = this.sessions.require(sessionId);
    const verdict = clientGatewayProtocolVersionVerdict(protocolVersion);
    if (verdict.kind === "accepted") return true;
    if (verdict.kind === "missing") {
      this.audit.record("session.protocol_version_missing", "Client hello carried no protocol version; accepted as compatible.", { sessionId, clientId: session.clientId });
      return true;
    }
    this.audit.record("session.protocol_version_refused", verdict.reason, { sessionId, clientId: session.clientId, protocolVersion: verdict.version });
    await this.transport.send(sessionId, this.transport.message("server.error", { code: "protocol_version_mismatch", message: verdict.reason }, session));
    await this.transport.send(sessionId, this.transport.message("server.disconnect", { reason: verdict.reason }, session));
    this.facade.disconnect(sessionId, "protocol version mismatch");
    return false;
  }
}
