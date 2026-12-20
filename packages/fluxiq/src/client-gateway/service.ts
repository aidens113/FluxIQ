import { ClientGatewayTransportBuildIdentity, type TrustedTransportBuildLease } from "./service/transport-build-identity/index.ts";
import type { TrustedModuleBuildIdentity } from "../runtime/build-identity/modules/index.ts";
import type {
  ClientGatewayActionCommand,
  ClientGatewayActionResponse,
  ClientGatewayActivity,
  ClientGatewayClientHello,
  ClientGatewayClientMessage,
  ClientGatewayEventHandler,
  ClientGatewayPairingChallenge,
  ClientGatewayReconcileAnswer,
  ClientGatewayServerMessage,
  ClientGatewaySession,
  ClientGatewaySocket,
  ClientGatewaySnapshotView
} from "./contracts.ts";
import type { JsonObject } from "../core/index.ts";
import type { EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayRevocationReason } from "@fluxiq/contracts/platform";
import { ClientGatewaySessionMetadataResolver } from "./service/session-metadata/index.ts";
export type { ClientGatewaySessionMetadata, ClientGatewaySessionMetadataProvider } from "./service/session-metadata/index.ts";
import type { ClientGatewayDurableActionOptions, ClientGatewayDurableActionResponse } from "./service/command-ledger/index.ts";
import {
  ClientGatewayAccess,
  ClientGatewayActivityPublisher,
  ClientGatewayAuditLog,
  ClientGatewayChangeFeed,
  ClientGatewayCommands,
  ClientGatewayConversationChangeDelivery,
  ClientGatewayEventBus,
  ClientGatewayHostEnrolment,
  ClientGatewayHostEnrolmentTickets,
  ClientGatewayModelAccessDelivery,
  ClientGatewayInbound,
  ClientGatewayLifecycle,
  ClientGatewayPairingFlow,
  ClientGatewayPairingRegistry,
  ClientGatewayProjectFocus,
  ClientGatewaySessionRegistry,
  ClientGatewayTraceHolders,
  ClientGatewayTraceTap,
  ClientGatewayTransport,
  ClientGatewayCredentialCustodian,
  ClientGatewayTrustedClientRegistry,
  ClientGatewayTrustGrant,
  ClientGatewayTrustIssuer,
  ClientGatewayViews,
  resolveClientGatewayConfig,
  withoutClientGatewayAddresses
} from "./service/index.ts";

export type {
  ClientGatewayChange,
  ClientGatewayChangeKind,
  ClientGatewayChangeListener,
  ClientGatewayChangesPort,
  ClientGatewayCommandClosure,
  ClientGatewayCommandOwnerRef,
  ClientGatewayEnrolmentRefusalCode,
  ClientGatewayHostEnrolmentRequest,
  ClientGatewayHostEnrolmentTicket,
  ClientGatewayLateActionResult,
  ClientGatewayActionProgressListener,
  ClientGatewayActionProgressPort,
  ClientGatewayLateActionResultListener,
  ClientGatewayManagedHosts,
  ClientGatewayItemKind,
  ClientGatewayServiceOptions,
  ClientGatewaySummaryItem,
  ClientGatewaySummaryPage,
  ClientGatewayTraceArtifactIntake,
  ClientGatewayTraceArtifactUpload,
  ClientGatewayTrustedClientStore,
  ClientGatewayApprovedTrustInput,
  ClientGatewayIssuedTrust,
  ClientGatewayTrustAuthority,
  ClientGatewayPeer,
  ClientGatewayPairingLimits,
  ClientGatewayPairingCapacityScope,
  ClientGatewayProjectFocusAuthority,
  ClientGatewayProjectFocusPort,
  ClientGatewayConversationReadAuthority,
  ClientGatewayConversationPushPort,
  ClientGatewaySecurityEventListener
} from "./service/index.ts";
export {
  CLIENT_GATEWAY_CHANGE_KINDS,
  CLIENT_GATEWAY_ENROLMENT_REFUSALS,
  CLIENT_GATEWAY_TRACE_TAP_STREAMS,
  CLIENT_GATEWAY_SECURITY_EVENT_TYPES,
  CLIENT_GATEWAY_TRANSPORT_EVENT_TYPES,
  ClientGatewayPairingCapacityError,
  ClientGatewayTrustIssuanceError,
  FLUXIQ_MANAGED_HOST_PRINCIPAL
} from "./service/index.ts";

import type { ClientGatewayActionProgressPort, ClientGatewayChangesPort, ClientGatewayConversationPushPort, ClientGatewayFacadePorts, ClientGatewayProjectFocusPort, ClientGatewayItemKind, ClientGatewayManagedHosts, ClientGatewayLateActionResultListener, ClientGatewayModelAccessPushPort, ClientGatewayPairingLimits, ClientGatewayPeer, ClientGatewaySecurityEventListener, ClientGatewayServiceOptions, ClientGatewaySummaryPage, ClientGatewayTraceArtifactIntake, ClientGatewayTraceArtifactUpload } from "./service/index.ts";

/**
 * The client gateway: pairing, durable client trust, session lifecycle, and the
 * command channel to a paired client.
 *
 * This class is a facade. It holds no gateway state of its own; each method
 * forwards to the collaborator under `service/` that owns the state it touches.
 * Its public surface is the gateway contract every program imports, so a method
 * is added or removed here only when that contract changes — the collaborators
 * behind it can be reshaped freely.
 */
export class ClientGatewayService {
  private readonly transportBuildIdentity = new ClientGatewayTransportBuildIdentity();
  private readonly trustedClients: ClientGatewayTrustedClientRegistry;
  private readonly transport: ClientGatewayTransport;
  private readonly events: ClientGatewayEventBus;
  private readonly views: ClientGatewayViews;
  readonly access: ClientGatewayAccess;
  private readonly pairingFlow: ClientGatewayPairingFlow;
  private readonly lifecycle: ClientGatewayLifecycle;
  private readonly inbound: ClientGatewayInbound;
  private readonly commands: ClientGatewayCommands;
  private readonly audit: ClientGatewayAuditLog;
  private readonly activity: ClientGatewayActivityPublisher;
  /** Where the layer owning identity and IAM installs what decides `client.focus_project` (`service/project-focus/`); unset, a focus is refused as unavailable. */
  readonly projectFocus: ClientGatewayProjectFocusPort;
  /**
   * Telling paired clients which chats changed (`server.conversation_changed`,
   * `service/project-focus/conversation-delivery.ts`): the layer owning
   * identity and IAM installs what decides which chats a person may read
   * (`setAuthority`; unset, none is told), and hands it each chat's change
   * (`publish`). The message skips the outbound queue and is dropped on a
   * closed socket.
   */
  readonly conversationPush: ClientGatewayConversationPushPort;
  /**
   * Telling paired clients their person's model access changed
   * (`server.model_access_changed`, `service/model-access/`): the layer owning
   * keys, identity and IAM installs what works out a person's state
   * (`setAuthority`; unset, none is told) and says when it may have changed
   * (`publish`). Each session is sent a state only when it differs from the
   * last one sent to it; skips the outbound queue, dropped on a closed socket.
   */
  readonly modelAccessPush: ClientGatewayModelAccessPushPort;
  /**
   * Pairing and client changes, signalled as they happen (`service/change-feed/`):
   * a change names only its kind and a version, never a code, a credential or
   * a client, so what changed is read from `snapshot()` under the reader's
   * own authority.
   */
  readonly changes: ClientGatewayChangesPort;
  /**
   * A client's progress on a command Core still awaits from it
   * (`client.action_progress`, t1099, `service/action-progress/`), read into
   * the contract's closed shape: what the command is waiting on, for a
   * person's live status line. Display only; a progress on any other command
   * never reaches a subscriber.
   */
  readonly actionProgress: ClientGatewayActionProgressPort;
  private readonly trace: ClientGatewayTraceTap;
  /**
   * The domains that say what Core already holds for a session that no recorded message carries (its latest
   * view of it, each held as a state update payload). A trace that claims the session records it with the
   * claim, so a replay begins from what the session showed, and the client is never asked for it.
   */
  readonly traceHolders = new ClientGatewayTraceHolders();
  private readonly pairings: ClientGatewayPairingRegistry;
  /**
   * Managed hosts (`service/enrolment/`): minting a host's one-time
   * enrolment ticket and ending its trust. In-process callers only: no route
   * reaches it, so neither a page nor a program can mint a ticket.
   */
  readonly managedHosts: ClientGatewayManagedHosts;
  /** Non-blocking advisory prepare hints sent unqueued to ready client sockets (`service/commands.ts`). */
  readonly prepareHints: { send(sessionId: string, hint: EnvironmentPrepareHint): boolean };
  /** Server-authorized client consent before a socket exists; never accepts authority from a client message. */
  readonly trust: ClientGatewayTrustIssuer;

  constructor(options: ClientGatewayServiceOptions = {}) {
    const config = resolveClientGatewayConfig(options);
    const audit = new ClientGatewayAuditLog(config.now, config.auditLimit);
    const events = new ClientGatewayEventBus();
    const sessions = new ClientGatewaySessionRegistry(config.now, config.sessionRetention);
    const changes = new ClientGatewayChangeFeed({ audit, events, sessions });
    // The per-address pairing cap reads the requesting session's peer address, which never leaves the gateway.
    // A code that lapses while its client still waits is renewed on the same socket (lifecycle.renewLapsedPairings); the registry is only read once the constructor has finished.
    const pairings = new ClientGatewayPairingRegistry(config, (sessionId) => sessions.get(sessionId)?.peer?.address ?? null, {
      changed: (kind) => changes.signal(kind),
      lapsed: (challenges) => this.lifecycle.renewLapsedPairings(challenges)
    });
    const trustedClients = new ClientGatewayTrustedClientRegistry(config);
    // An ended session is its client's no longer once its trust does not hold, whichever way that trust ended.
    sessions.setTrustHeld((trustedClientId) => {
      const trusted = trustedClients.get(trustedClientId);
      return trusted !== undefined && trustedClients.isActive(trusted);
    });
    // Routes what the gateway sends and receives into the traces of the episodes that claim it; inert without `options.trace`.
    const trace = new ClientGatewayTraceTap({ source: options.trace, clientIdOf: (sessionId) => sessions.get(sessionId)?.clientId, sessionViewOf: (sessionId) => sessions.get(sessionId), holdsOf: (sessionId) => this.traceHolders.of(sessionId) });
    const transport = new ClientGatewayTransport(sessions, config.now, trace, config.createId);
    // Collaborators call back into this service's public surface through this
    // object, never through the collaborator that owns the method, so an
    // override or a stub on a public method is still honoured.
    const facade: ClientGatewayFacadePorts = {
      ready: () => this.ready(),
      disconnect: (sessionId, reason) => this.disconnect(sessionId, reason),
      revokeTrustedClient: (trustedClientId, reason, revokedFor) => this.revokeTrustedClient(trustedClientId, reason, revokedFor)
    };
    const custody = new ClientGatewayCredentialCustodian(options.credentialCustody, audit);
    const sessionMetadata = new ClientGatewaySessionMetadataResolver({ sessions, trustedClients, transport, audit, facade, provider: options.sessionMetadata });
    this.trust = new ClientGatewayTrustIssuer({ config, trustedClients, authority: options.trustAuthority, sessions, transport, audit, trace, facade, custody });
    // Pairing and enrolment grant trust through this one path.
    const trustGrant = new ClientGatewayTrustGrant({ sessions, trustedClients, transport, audit, events, trace, facade, custody, sessionMetadata });
    const pairingFlow = new ClientGatewayPairingFlow({ config, pairings, sessions, transport, audit, facade, trustGrant });
    const enrolment = new ClientGatewayHostEnrolment({ tickets: new ClientGatewayHostEnrolmentTickets(config.now), sessions, trustedClients, transport, audit, trustGrant, facade });
    const lifecycle = new ClientGatewayLifecycle({ config, sessions, trustedClients, transport, audit, events, pairingFlow, enrolment, trace, facade, custody, sessionMetadata });
    const commands = new ClientGatewayCommands({ config, sessions, transport, audit, events, resolveCommandLedger: options.resolveCommandLedger, commandOwner: options.commandOwner, hostLease: options.hostLease, datasetCaptures: options.datasetCaptures,
      // A lease target's domain is the server-bound one of the session's active trust record; a revoked or expired trust gives none, so no lease is stamped for it.
      hostLeaseTarget: (session) => {
        const trusted = session.trustedClientId ? trustedClients.get(session.trustedClientId) : undefined;
        return { sessionId: session.sessionId, domainId: trusted && trustedClients.isActive(trusted) ? trusted.domainId : undefined, ...(session.channelScope !== undefined ? { channelScope: session.channelScope } : {}) };
      }, channelScope: options.channelScope, trace });

    this.trustedClients = trustedClients;
    this.changes = changes;
    this.pairings = pairings;
    this.audit = audit;
    this.transport = transport;
    this.events = events;
    this.pairingFlow = pairingFlow;
    this.managedHosts = enrolment;
    this.lifecycle = lifecycle;
    this.commands = commands;
    this.prepareHints = { send: (sessionId, hint) => commands.sendPrepareHint(sessionId, hint) };
    this.actionProgress = commands.progress;
    this.trace = trace;
    this.access = new ClientGatewayAccess({ sessions, trustedClients, transport, audit, lifecycle, trace, facade, custody });
    const projectFocus = new ClientGatewayProjectFocus({ sessions, transport, audit, authority: options.projectFocusAuthority });
    this.projectFocus = projectFocus;
    this.inbound = new ClientGatewayInbound({ sessions, transport, events, lifecycle, pairingFlow, commands, projectFocus, audit, trace, facade });
    // Activity reaches a person-paired session only while its person may read the project (project-focus/activity-delivery.ts).
    this.activity = new ClientGatewayActivityPublisher(sessions, transport, projectFocus.activity);
    // A chat's change reaches a person-paired session only while its person may read that chat (project-focus/conversation-delivery.ts).
    this.conversationPush = new ClientGatewayConversationChangeDelivery({ sessions, transport, audit, events });
    // A person's model access reaches only their own person-paired sessions, and only when it changed (model-access/delivery.ts).
    this.modelAccessPush = new ClientGatewayModelAccessDelivery({ sessions, transport, audit, events });
    this.views = new ClientGatewayViews({ config, sessions, pairings, trustedClients, audit, channelScope: options.channelScope });
  }

  /** Trusted local transport binds before IO; legacy callers remain unattested. */
  bindTransportBuildIdentity(identity?: TrustedModuleBuildIdentity | null): TrustedTransportBuildLease { return this.transportBuildIdentity.bind(identity); }
  readTransportBuildIdentity(): TrustedModuleBuildIdentity | null { return this.transportBuildIdentity.read(); }

  async ready(): Promise<void> {
    await this.trustedClients.ready();
  }

  snapshot(): ClientGatewaySnapshotView {
    return this.views.snapshot();
  }

  summary(): { enabled: boolean; publicUrl?: string; counts: Record<ClientGatewayItemKind, number> } {
    return this.views.summary();
  }

  listSummaryItems(input: { kind: ClientGatewayItemKind; afterId?: string | null; limit?: number; search?: string }): ClientGatewaySummaryPage {
    return this.views.listSummaryItems(input);
  }

  async authorizeToken(token: string | null | undefined): Promise<ClientGatewaySession | null> {
    return this.access.authorizeToken(token);
  }

  createPairing(input: {
    projectId?: string | null;
    userId?: string;
    ttlMs?: number;
    requestedBySessionId?: string;
    requestedByClientId?: string;
    requestedByClientName?: string;
  } = {}): ClientGatewayPairingChallenge {
    return this.pairingFlow.create(input);
  }

  async approvePairing(pairingCode: string, input: { approvedByUserId: string; approvedBySessionId?: string | undefined }): Promise<ClientGatewaySession | null> {
    return this.pairingFlow.approve(pairingCode, input);
  }

  /** Ends a client's trust; `revokedFor` is what the client is told (`ClientGatewayAccess.revokeTrustedClient`), omitted to follow the reason. */
  async revokeTrustedClient(trustedClientId: string, reason = "revoked by operator", revokedFor?: ClientGatewayRevocationReason | null): Promise<boolean> {
    return revokedFor === undefined ? this.access.revokeTrustedClient(trustedClientId, reason) : this.access.revokeTrustedClient(trustedClientId, reason, revokedFor);
  }

  /** Whether this is an active trusted client acting for this person: what a stored holder must be before anything is boxed to it. */
  async vouchesForClient(trustedClientId: string, userId: string): Promise<boolean> {
    await this.ready();
    const client = this.trustedClients.get(trustedClientId);
    return client !== undefined && client.approvedByUserId === userId && this.trustedClients.isActive(client);
  }

  /** The trusted client a gateway session is paired as, connected or not; undefined for an unpaired or unknown session. No credential. */
  trustedClientIdOf(sessionId: string): string | undefined {
    return this.lifecycle.trustedClientIdOf(sessionId);
  }

  dismissPairing(pairingCode: string): boolean {
    return this.pairingFlow.dismiss(pairingCode);
  }

  /**
   * `peer` is where the transport says the connection came from. It is kept on
   * the gateway's own session record for the per-address pairing cap and is
   * never in the returned session, an event or the snapshot; the audit carries
   * its prefix only.
   */
  connect(input: { socket?: ClientGatewaySocket; hello?: ClientGatewayClientHello; peer?: ClientGatewayPeer } = {}): ClientGatewaySession {
    return this.lifecycle.connect(input);
  }

  /**
   * Replaces the caps on pairing challenges waiting for approval; the
   * transport calls it at start with its profile's limits. Challenges already
   * waiting are kept. Throws on a value that is not a positive whole number.
   */
  setPairingLimits(limits: ClientGatewayPairingLimits): void {
    this.pairings.setLimits(limits);
  }

  /**
   * Hears every security event as it is recorded (`CLIENT_GATEWAY_SECURITY_EVENT_TYPES`
   * and everything `recordTransportEvent` reports), so the web layer can
   * persist what the bounded audit ring will overwrite. Returns the unsubscribe.
   */
  onSecurityEvent(listener: ClientGatewaySecurityEventListener): () => void {
    return this.audit.onSecurityEvent(listener);
  }

  /**
   * Audits a refusal the transport made before or beside the gateway (an
   * Origin refused, a frame too large, a hello deadline missed, a rate limit;
   * `CLIENT_GATEWAY_TRANSPORT_EVENT_TYPES`), into the same ring and to the
   * security listeners. A full address in `metadata` is dropped and a `peer`
   * is kept as its prefix.
   */
  recordTransportEvent(type: string, message: string, metadata?: JsonObject): void {
    if (typeof type !== "string" || !type) throw new Error("client_gateway.transport_event_type_required");
    this.audit.recordSecurity(type, message, withoutClientGatewayAddresses(metadata));
  }

  disconnect(sessionId: string, reason = "disconnected"): ClientGatewaySession | null {
    return this.lifecycle.disconnect(sessionId, reason);
  }

  /**
   * Attaches a session under a channel scope (`service/channel-scope/`): an
   * offline trial's recorded client or a unit test's scripted one, answering
   * through `receive` like any client. It is ready without pairing, never
   * stored as a trusted client, and given a client id of its own; it is seen
   * and reached only from inside `scopeId`, and nothing outside it can send to
   * it. Disconnect it with `disconnect` when the scope ends.
   */
  attachScopedSession(input: { scopeId: string; socket: ClientGatewaySocket; hello: ClientGatewayClientHello }): ClientGatewaySession {
    return this.lifecycle.attachScoped(input);
  }

  /** Whether `sessionId` was attached under a channel scope, so what it sends is never taken in as a live observation. */
  isScopedSession(sessionId: string): boolean {
    return this.lifecycle.isScoped(sessionId);
  }

  onEvent(handler: ClientGatewayEventHandler): () => void {
    return this.events.subscribe(handler);
  }
  /**
   * Hears every action result that arrives after Core stopped waiting for its
   * command -- timed out, marked uncertain, closed or already settled -- from
   * the client the command was sent to. Such a result resolves nothing; this is
   * how it reaches the run's evidence.
   */
  onLateActionResult(listener: ClientGatewayLateActionResultListener): () => void {
    return this.commands.onLateActionResult(listener);
  }

  async receiveRaw(sessionId: string, rawMessage: string): Promise<void> {
    await this.inbound.receiveRaw(sessionId, rawMessage);
  }

  async receive(sessionId: string, message: ClientGatewayClientMessage): Promise<void> {
    await this.inbound.receive(sessionId, message);
  }

  /**
   * A trace artifact a paired client uploaded for a traced command (D13):
   * refused when its bytes do not hash to `sha256`, otherwise recorded into
   * every open trace claiming the session. Answers how many traces took it;
   * none is not a failure -- the trace that asked may have closed meanwhile.
   */
  receiveTraceArtifact(sessionId: string, upload: ClientGatewayTraceArtifactUpload): ClientGatewayTraceArtifactIntake {
    return this.trace.artifact(sessionId, upload);
  }

  async startRecording(sessionId: string, input: { recordingId: string; projectId?: string | null; taskId?: string; domainId?: string }): Promise<void> {
    await this.commands.startRecording(sessionId, input);
  }

  async stopRecording(sessionId: string, recordingId?: string): Promise<void> {
    await this.commands.stopRecording(sessionId, recordingId);
  }

  async captureSnapshot(sessionId: string, input: { kind?: string; metadata?: JsonObject } = {}): Promise<void> {
    await this.commands.captureSnapshot(sessionId, input);
  }

  executeAction(sessionId: string, command: ClientGatewayActionCommand): ClientGatewayActionResponse;
  executeAction(sessionId: string, command: ClientGatewayActionCommand, options: ClientGatewayDurableActionOptions): ClientGatewayDurableActionResponse;
  executeAction(sessionId: string, command: ClientGatewayActionCommand, options?: ClientGatewayDurableActionOptions): ClientGatewayActionResponse | ClientGatewayDurableActionResponse {
    return arguments.length > 2 ? this.commands.executeAction(sessionId, command, options!) : this.commands.executeAction(sessionId, command);
  }

  /**
   * Asks the client a command was sent to what became of it -- `landed` with
   * the result it kept, `not_seen`, `running` or `unknown` -- by command id,
   * as a question it answers from what it kept and never by acting (C8, B3).
   * A command whose answer never came is asked about this way before it is
   * settled `timed_out`. `undefined` when no session of that client declared
   * it answers, or the command is not one this gateway remembers sending.
   */
  reconcileAction(commandId: string): Promise<ClientGatewayReconcileAnswer | undefined> {
    return this.commands.reconcileAction(commandId);
  }
  /** Finish pending action accounting, leased durable ports and the trusted clients' first read before program storage shuts down. */
  async close(): Promise<void> {
    try {
      await this.commands.close();
    } finally {
      await this.trustedClients.settled();
    }
  }

  async sendPing(sessionId: string): Promise<void> {
    await this.commands.sendPing(sessionId);
  }

  async sendError(sessionId: string, input: { message: string; code?: string; metadata?: JsonObject }): Promise<void> {
    await this.commands.sendError(sessionId, input);
  }

  markActiveRecording(sessionId: string, input: { recordingId: string; projectId?: string | null }): void {
    this.commands.markActiveRecording(sessionId, input);
  }

  /**
   * Pushes `server.activity` to every ready session that advertised the
   * activity capability and is bound to `target.projectId` or to no project.
   * A session a person paired receives it only while that person may read
   * the project, as the installed focus authority decides; that decision is
   * reused until the authority is installed again, and losing access to the
   * session's own project moves it and sends `server.project_access_ended`
   * (`service/project-focus/activity-delivery.ts`). The message skips the
   * outbound queue and is dropped on a closed socket. Returns how many
   * sessions it was sent to, or queued for behind that decision.
   */
  publishActivity(activity: ClientGatewayActivity, target: { projectId: string }): number {
    return this.activity.publish(activity, target);
  }

  /**
   * Records an operational gateway event for the operator without telling the
   * client anything. `sendError` is the only other way into the audit log, and
   * it also puts `server.error` on the wire, which a client is entitled to read
   * as a failed connection. Use this for something the operator has to be able
   * to see and the client can do nothing about — a message that arrived too
   * late to be kept, for instance.
   */
  recordAuditEvent(input: { type: string; message: string; sessionId?: string; metadata?: JsonObject }): void {
    this.audit.record(input.type, input.message, {
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(input.metadata ?? {})
    });
  }

  outbound(sessionId: string): ClientGatewayServerMessage[] {
    return this.transport.outbound(sessionId);
  }

  clearOutbound(sessionId: string): void {
    this.transport.clearOutbound(sessionId);
  }
}
