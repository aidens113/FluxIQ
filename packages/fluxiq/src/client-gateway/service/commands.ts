import type {
  ClientGatewayActionCommand,
  ClientGatewayActionResponse,
  ClientGatewayActionResult,
  ClientGatewayDatasetCaptureAck,
  ClientGatewayOutstandingCommand,
  ClientGatewayReconcileAnswer,
  ClientGatewaySession
} from "@fluxiq/contracts/client-gateway";
import type { EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../core/index.ts";
import type { ClientGatewayAuditLog } from "./audit-log.ts";
import { COMMAND_ANSWER_MARGIN_MS } from "./command-answer-margin.ts";
import type { ClientGatewayConfig } from "./config.ts";
import type { ClientGatewaySessionRegistry } from "./sessions.ts";
import type { ClientGatewayTransport } from "./transport.ts";
import type { ClientGatewayTimerSource, PendingCommand } from "./types.ts";
import { ClientGatewayCommandContext, ClientGatewayDurableDispatch, type ClientGatewayDurableActionOptions, type ClientGatewayDurableActionResponse } from "./command-ledger/index.ts";
import type { ClientGatewayEventBus } from "./event-bus.ts";
import type { ClientGatewayServiceOptions } from "./types.ts";
import { CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS, readClientGatewayActionResult, type ClientGatewayActionResultReading } from "./action-result-reading.ts";
import { ClientGatewayCommandHistory, type ClientGatewayCommandClosure, type ClientGatewayLateActionResult, type ClientGatewayLateActionResultListener } from "./command-history.ts";
import { clientGatewayCommandClient, ClientGatewayCommandReconciler, ClientGatewayCommandRetirement, clientGatewayDeclareOutstandingCommands, clientGatewayReconciledResult, clientGatewaySessionAnswersReconcile, readClientGatewayCommandsForgotten, type ClientGatewayReconcileRoute } from "./command-reconcile/index.ts";
import { clientGatewayHostLeaseRefusal, clientGatewayHostLeaseStamp, type ClientGatewayHostLeaseRefusalCode } from "./host-lease/index.ts";
import { clientGatewayChannelScopeAdmission, clientGatewayChannelScopeRefusal, ClientGatewayChannelScopeRefusedError, type ClientGatewayChannelScopeRefusalCode } from "./channel-scope/index.ts";
import type { InternalSession } from "./types.ts";
import type { ClientGatewayHostLeaseTarget } from "./host-lease/index.ts";
import { ClientGatewayHostLeaseAdmissionRefusal as AdmissionRefusal } from "./host-lease/index.ts";
import type { ClientGatewayTraceTap } from "./trace-tap/index.ts";
import { ClientGatewayActionProgressRelay, readClientGatewayActionProgress } from "./action-progress/index.ts";
import { ClientGatewayDatasetCaptureHandler } from "./dataset-capture/index.ts";

/** What became of a client's progress on a running command: told to its dispatcher, or dropped (malformed, unknown, settled, or from another session). */
export type ClientGatewayProgressDisposition = "progress_relayed" | "progress_dropped";

/**
 * A command Core sent and has not yet closed: what a reconcile question about
 * it names, and whether its client is told when it is settled for good. Kept
 * from dispatch to closure only, so it holds exactly the open commands.
 */
type OpenCommand = { client: string; answersReconcile: boolean };

/** What became of a client's action result. `late`: it answered a command Core no longer awaited, and went to the run's evidence. */
export type ClientGatewayResultDisposition = "settled" | "unknown_command" | "wrong_session" | "suppressed" | "late";

type CommandCollaborators = {
  config: ClientGatewayConfig;
  sessions: ClientGatewaySessionRegistry;
  transport: ClientGatewayTransport;
  audit: ClientGatewayAuditLog;
  events: ClientGatewayEventBus;
  resolveCommandLedger?: ClientGatewayServiceOptions["resolveCommandLedger"];
  commandOwner?: ClientGatewayServiceOptions["commandOwner"];
  hostLease?: ClientGatewayServiceOptions["hostLease"];
  hostLeaseTarget?: (session: InternalSession) => ClientGatewayHostLeaseTarget;
  channelScope?: ClientGatewayServiceOptions["channelScope"];
  trace: ClientGatewayTraceTap;
  datasetCaptures?: ClientGatewayServiceOptions["datasetCaptures"];
};

/** A non-durable pending command with an idle answer wait that active streaming may re-arm. */
type LivePendingCommand = PendingCommand & { refresh(): boolean; markReconciling(): boolean };

/**
 * Everything the server asks a paired client to do, plus the pending-command
 * table that matches an action result back to the caller waiting on it.
 */
export class ClientGatewayCommands {
  private readonly pending = new Map<string, LivePendingCommand>();
  private readonly sent = new Set<string>();
  readonly captures: ClientGatewayDatasetCaptureHandler;
  private readonly captureCleanupErrors: unknown[] = [];
  private readonly durable: ClientGatewayDurableDispatch;
  private readonly history: ClientGatewayCommandHistory;
  private readonly reconciler: ClientGatewayCommandReconciler;
  private readonly retirement: ClientGatewayCommandRetirement;
  private readonly open = new Map<string, OpenCommand>();
  /** Where a relayed `client.action_progress` goes (`relayProgress`); the facade hands it out as `actionProgress`. */
  readonly progress = new ClientGatewayActionProgressRelay();
  private readonly commandOwner: ClientGatewayServiceOptions["commandOwner"];
  private readonly hostLease: ClientGatewayServiceOptions["hostLease"];
  private readonly hostLeaseTarget: (session: InternalSession) => ClientGatewayHostLeaseTarget;
  private readonly channelScope: ClientGatewayServiceOptions["channelScope"];
  private closed = false;
  private readonly config: ClientGatewayConfig;
  private readonly sessions: ClientGatewaySessionRegistry;
  private readonly transport: ClientGatewayTransport;
  private readonly audit: ClientGatewayAuditLog;
  private readonly trace: ClientGatewayTraceTap;

  constructor(collaborators: CommandCollaborators) {
    this.config = collaborators.config;
    this.sessions = collaborators.sessions;
    this.transport = collaborators.transport;
    this.audit = collaborators.audit;
    this.trace = collaborators.trace;
    this.captures = new ClientGatewayDatasetCaptureHandler({ ...(collaborators.datasetCaptures ? { storage: collaborators.datasetCaptures } : {}), outstanding: (commandId, sessionId) => this.durable.awaitsAnswerFrom(commandId, sessionId) || (this.sent.has(commandId) && this.pending.get(commandId)?.sessionId === sessionId) });
    collaborators.events.subscribe((event) => { if (event.type === "session.disconnected") void this.captures.releaseSessionGrants(event.session.sessionId).catch((error: unknown) => this.captureCleanupErrors.push(error)); });
    this.durable = new ClientGatewayDurableDispatch({ ...collaborators, captures: this.captures, ...(collaborators.resolveCommandLedger ? { resolve: collaborators.resolveCommandLedger } : {}), reconcile: (commandId, timers) => this.reconcileDurable(commandId, timers) });
    // What is kept of each command follows what it is kept for, never a count (`./command-history.ts`).
    this.history = new ClientGatewayCommandHistory(collaborators.config.now, { clientKnown: (client) => this.sessions.hasClient(client) });
    this.sessions.onGone((sessionId, client) => this.history.sessionGone(sessionId, client));
    this.reconciler = new ClientGatewayCommandReconciler({ sessions: this.sessions, transport: this.transport, audit: this.audit, answerMs: collaborators.config.reconcileAnswerMs });
    this.retirement = new ClientGatewayCommandRetirement({ sessions: this.sessions, transport: this.transport, audit: this.audit, retiring: (_sessionId, commandIds) => { for (const commandId of commandIds) this.history.retiring(commandId); } });
    // A session that becomes ready hears, before any command on it, which earlier commands Core may still ask about (`./command-reconcile/declaration.ts`).
    // It is told when its session.ready is emitted, or sooner, the moment anything resolves it as ready to send to (`./sessions.ts`, ready gate).
    this.sessions.setReadyGate((session) => this.declareOutstanding(session));
    collaborators.events.subscribe((event) => {
      if (event.type !== "session.ready") return;
      const session = this.sessions.get(event.session.sessionId);
      if (session) this.sessions.passReadyGate(session);
    });
    this.commandOwner = collaborators.commandOwner;
    this.hostLease = collaborators.hostLease;
    this.hostLeaseTarget = collaborators.hostLeaseTarget ?? ((session) => ({ sessionId: session.sessionId, domainId: undefined, ...(session.channelScope !== undefined ? { channelScope: session.channelScope } : {}) }));
    this.channelScope = collaborators.channelScope;
  }

  async startRecording(sessionId: string, input: { recordingId: string; projectId?: string | null; taskId?: string; domainId?: string }): Promise<void> {
    const session = this.sessions.requireReady(sessionId);
    session.activeRecordingId = input.recordingId;
    if (input.projectId !== undefined) session.projectId = input.projectId;
    await this.transport.send(sessionId, this.transport.message("server.start_recording", input, session));
  }

  async stopRecording(sessionId: string, recordingId?: string): Promise<void> {
    const session = this.sessions.requireReady(sessionId);
    const payload = recordingId ?? session.activeRecordingId ? { recordingId: recordingId ?? session.activeRecordingId ?? "" } : {};
    await this.transport.send(sessionId, this.transport.message("server.stop_recording", payload, session));
    session.activeRecordingId = null;
  }

  async captureSnapshot(sessionId: string, input: { kind?: string; metadata?: JsonObject } = {}): Promise<void> {
    const session = this.sessions.requireReady(sessionId);
    // A snapshot request across a channel scope (`./channel-scope/`) has no result to refuse with, so it throws, unsent.
    const crossing = this.channelCrossing(session);
    if (crossing) {
      this.auditChannelRefusal({ sessionId, kind: "capture_snapshot", code: crossing });
      this.trace.synthesized(null, "server.capture_snapshot", { outcome: "refused_unsent", code: crossing, sessionId });
      throw new ClientGatewayChannelScopeRefusedError(crossing);
    }
    await this.transport.send(sessionId, this.transport.message("server.capture_snapshot", {
      ...(input.kind !== undefined ? { kind: input.kind } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {})
    }, session));
  }

  executeAction(sessionId: string, command: ClientGatewayActionCommand): ClientGatewayActionResponse;
  executeAction(sessionId: string, command: ClientGatewayActionCommand, options: ClientGatewayDurableActionOptions): ClientGatewayDurableActionResponse;
  executeAction(sessionId: string, input: ClientGatewayActionCommand, options?: ClientGatewayDurableActionOptions): ClientGatewayActionResponse | ClientGatewayDurableActionResponse {
    if (this.closed) throw new Error("client_gateway.closed");
    if (arguments.length > 2) return this.executeDurable(sessionId, input, options!);
    // Every command says whether its act can last (`ClientGatewayActionCommand.lasting`); one that does not is never sent.
    if (typeof input.lasting !== "boolean") throw new Error("client_gateway.lasting_missing");
    const session = this.sessions.requireReady(sessionId);
    const commandId = this.config.createId("command");
    // A target across the dispatching channel scope (`./channel-scope/`) is refused here, unsent, before any lease is read.
    const crossing = this.channelCrossing(session);
    if (crossing) return this.refuseForChannel({ sessionId, session, commandId, command: input, code: crossing });
    // The lease of the scope dispatching it (`./host-lease/`); a stale or foreign one is refused here, unsent.
    const destination = this.hostLeaseTarget(session);
    const leased = clientGatewayHostLeaseStamp(input, this.hostLease, destination);
    if (leased.refused) return this.refuseForLease({ sessionId, session, commandId, command: input, code: leased.refused });
    const command = leased.command;
    const owner = this.readOwner();
    const datasetCapture = this.captures.issue(session, commandId, undefined, command.metadata?.datasetCaptureRequired === true);
    this.openCommand({ commandId, sessionId, client: clientGatewayCommandClient(session), actionType: command.actionType, durable: false, owner }, command, session);
    // Under a traced episode the command is marked for capture before it is recorded and sent (`./trace-tap/`).
    const message = this.trace.stampAction(this.transport.message("server.execute_action", { ...command, commandId, ...(datasetCapture ? { datasetCapture } : {}) }, session), owner);
    // The client is sent the command's own timeout, unchanged, and reports its
    // own timeout when that runs out; waiting only as long would discard that
    // answer, so a sent timeout is waited on for the answer margin longer.
    const waitMs = command.timeoutMs === undefined ? this.config.commandTimeoutMs : command.timeoutMs + COMMAND_ANSWER_MARGIN_MS;
    // A command sent inside a scope with its own timers waits on them, as does its reconcile question (`./channel-scope/source.ts`).
    const timers = this.scopeTimers();
    const startTimer = timers ?? this.config.startTimer;
    let invoked = false, expired = false, reconciling = false;
    let timeout: ReturnType<ClientGatewayTimerSource> | undefined;
    const arm = () => {
      timeout?.cancel();
      timeout = startTimer({ kind: "answer", commandId }, waitMs, () => {
        if (!invoked) expired = true;
        else void this.answerNeverCame(commandId, waitMs, timers);
      });
    };
    const result = new Promise<ClientGatewayActionResult>((resolve) => {
      this.pending.set(commandId, {
        sessionId,
        resolve,
        timeout: { cancel: () => timeout?.cancel() },
        refresh: () => {
          if (!invoked || reconciling || this.closed) return false;
          arm();
          return true;
        },
        markReconciling: () => {
          if (reconciling) return false;
          reconciling = true;
          return true;
        }
      });
    });
    void this.transport.send(sessionId, message, {
      prepare: arm,
      admit: (current) => {
        if (!current) throw new AdmissionRefusal("session_unavailable");
        if (expired) throw new AdmissionRefusal("timeout_before_send");
        const target = this.hostLeaseTarget(current);
        if (target.domainId !== destination.domainId || target.channelScope !== destination.channelScope) throw new AdmissionRefusal("host_lease.holder_mismatch");
        const final = clientGatewayHostLeaseStamp(command, this.hostLease, target);
        if (final.refused) throw new AdmissionRefusal(final.refused);
        if (JSON.stringify(final.command.lease) !== JSON.stringify(command.lease)) throw new AdmissionRefusal("host_lease.holder_mismatch");
        if (this.channelCrossing(current)) throw new AdmissionRefusal("host_lease.holder_mismatch");
      },
      invoking: () => {
        invoked = true;
        this.sent.add(commandId);
      },
      refuse: (error) => { invoked = false;
        if (AdmissionRefusal.code(error)) throw error;
        throw new AdmissionRefusal("preparation_failed"); }
    }).catch((error) => {
      // best-effort: after socket invocation the pending answer/reconcile timer still owns the unresolved effect; only private unsent preparation proofs settle here.
      const code = invoked ? undefined : AdmissionRefusal.code(error);
      if (!code) return; // A socket invocation may have acted; its answer/reconcile timer still owns that outcome.
      const pending = this.pending.get(commandId);
      if (!pending) return;
      this.pending.delete(commandId);
      this.sent.delete(commandId);
      void this.captures.releaseGrants(commandId).catch((cleanupError: unknown) => this.captureCleanupErrors.push(cleanupError));
      pending.timeout.cancel();
      // Never sent, so the client has nothing of it to forget.
      this.open.delete(commandId);
      this.closeCommand(commandId, "settled");
      const failure = code.startsWith("host_lease.") ? clientGatewayHostLeaseRefusal(commandId, code as ClientGatewayHostLeaseRefusalCode)
        : { commandId, status: "failed" as const, failure: { category: "action_failed" as const, code: `client_gateway.${code}`, retryable: true, stage: "dispatch" as const, effect: "unacted" as const } };
      pending.resolve(failure);
      this.trace.synthesized(commandId, "server.execute_action", { outcome: "refused_unsent", code, sessionId });
    });
    this.audit.record("command.dispatched", "Action command dispatched to client.", { sessionId, commandId, actionType: command.actionType });
    return { commandId, message, result };
  }

  /**
   * Bind a pending answer to its dispatched session before changing any state.
   * A result for a command this gateway sent but no longer awaits is late: it
   * resolves nothing, and goes to the late-result listeners instead.
   * `delivered` hears the result handed to the waiting caller, when one is
   * (a trace keeps its digest: `./trace-tap/`).
   */
  async settle(senderSessionId: string, reading: ClientGatewayActionResultReading, delivered?: (result: ClientGatewayActionResult) => void): Promise<ClientGatewayResultDisposition> {
    let result = reading.result;
    if (this.durable.has(result?.commandId)) return await this.durable.settle(senderSessionId, result, delivered);
    const pending = this.pending.get(result.commandId);
    if (!pending) return await this.settleLate(senderSessionId, reading);
    if (pending.sessionId !== senderSessionId) return "wrong_session";
    pending.timeout.cancel();
    this.pending.delete(result.commandId);
    this.sent.delete(result.commandId);
    try {
      result = await this.captures.settled(result.commandId, result);
    } catch (error) {
      // The answer came and could not be taken, so the command is unanswered: its caller is told, never left waiting.
      this.closeCommand(result.commandId, "uncertain");
      pending.resolve(readClientGatewayActionResult({ commandId: result.commandId, status: CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS }).result);
      throw error;
    }
    this.closeCommand(result.commandId, "settled");
    delivered?.(result);
    pending.resolve(result);
    return "settled";
  }

  /**
   * Asks the client a command was sent to what became of it (C8, B3): answered
   * from what the client kept, never by acting. `undefined` when no session of
   * that client answers such a question, or the command is not one this
   * gateway remembers sending. Asked inside a scope with its own timers, its
   * waits run on them.
   */
  async reconcileAction(commandId: string): Promise<ClientGatewayReconcileAnswer | undefined> {
    return await this.reconcileWith(commandId, this.scopeTimers());
  }

  /**
   * `reconcileAction`, its waits on `timers` when given (the timer source of
   * the scope the command was dispatched in). Only an open command is asked
   * about: a closed one is settled for good and its client may already have
   * forgotten it (`server.retire_commands`), so asking could only mislead.
   */
  private async reconcileWith(commandId: string, timers: ClientGatewayTimerSource | undefined): Promise<ClientGatewayReconcileAnswer | undefined> {
    const route = this.askable(commandId);
    if (!route) return undefined;
    return await this.reconciler.reconcile(route, commandId, timers);
  }

  /**
   * What a reconcile question about `commandId` would name, or nothing when
   * Core could not ask about it: it must be open, and its route remembered.
   * This is the only gate on asking, for live and durable commands alike: a
   * durable command is asked about through `reconcileWith` too, and a Core
   * that restarted holds no open command from before, nor asks about one (its
   * ledger answers a claimed command from its record, never the client). So
   * the declaration (`declareOutstanding`) names exactly what this admits.
   */
  private askable(commandId: string): ClientGatewayReconcileRoute | undefined {
    const route = this.history.route(commandId);
    if (!route || !this.open.has(commandId)) return undefined;
    return route;
  }

  /**
   * The ready gate (`./sessions.ts`): tells `session`'s client, before any
   * command on it, every earlier command of that client Core may still ask
   * about, read from the open commands as they stand now and sent in this same
   * turn. A command that closes after this is retired on a live session, after
   * the declaration that named it. A scoped session is never declared to: its
   * client id is minted fresh, so no earlier command can be its.
   */
  private declareOutstanding(session: InternalSession): void {
    if (this.closed || session.channelScope !== undefined) return;
    const commands: ClientGatewayOutstandingCommand[] = [];
    const client = clientGatewayCommandClient(session);
    for (const commandId of this.open.keys()) {
      const route = this.askable(commandId);
      if (route && route.client === client && route.sessionId !== session.sessionId) commands.push({ commandId, sessionId: route.sessionId });
    }
    // As it goes out, in this turn, it covers every command of this client closed by now: it leaves them out.
    const declaring = (declared: InternalSession) => this.history.declared(clientGatewayCommandClient(declared), declared.sessionId);
    void clientGatewayDeclareOutstandingCommands({ transport: this.transport, audit: this.audit, declaring }, session, commands);
  }

  /**
   * A client's `client.commands_forgotten`: it applied a retirement or a
   * declaration, and Core may forget what it kept of the closed commands that
   * covered, apart from those it will still report (`./command-history.ts`).
   * False, changing nothing, when the payload does not read, names another
   * session's declaration, or names a command sent to another client.
   */
  forgotten(senderSessionId: string, payload: unknown): boolean {
    const ack = readClientGatewayCommandsForgotten(payload, senderSessionId);
    return ack !== undefined && this.history.forgotten(clientGatewayCommandClient(this.sessions.require(senderSessionId)), ack);
  }

  /** Remembers a command as it is sent: in the history, and as open until it is closed. */
  private openCommand(input: Parameters<ClientGatewayCommandHistory["opened"]>[0], command: ClientGatewayActionCommand, session: ClientGatewaySession): void {
    this.history.opened(input);
    this.open.set(input.commandId, { client: input.client, answersReconcile: clientGatewaySessionAnswersReconcile(session) });
  }

  /**
   * Records how Core stopped waiting for a command. Once closed it is settled
   * for good, so a client that answers reconcile questions is told it may
   * forget it (`./command-reconcile/retirement.ts`); a gateway closing tells
   * nobody anything.
   */
  private closeCommand(commandId: string, closedAs: ClientGatewayCommandClosure): void {
    this.history.closed(commandId, closedAs);
    const open = this.open.get(commandId);
    if (!open) return;
    this.open.delete(commandId);
    if (open.answersReconcile && closedAs !== "closed") this.retirement.retire(open.client, commandId);
  }

  /** A client's answer to `server.reconcile_command`; false when nobody asked it that. */
  answerReconcile(senderSessionId: string, payload: unknown): boolean {
    return this.reconciler.answer(clientGatewayCommandClient(this.sessions.require(senderSessionId)), payload);
  }

  /**
   * A client's `client.action_progress` (t1099): relayed to the dispatcher's
   * listeners only when it reads in the contract's shape and names a command
   * this gateway sent to `senderSessionId` and still awaits. Anything else is
   * dropped without a word to the client: a progress is display only, and a
   * late or stray one has nobody to tell. Which it was depends on the
   * gateway's own state alone, never on who listens, so a replay of the same
   * trace records the same disposition.
   */
  relayProgress(senderSessionId: string, payload: unknown): ClientGatewayProgressDisposition {
    const progress = readClientGatewayActionProgress(payload);
    if (progress === undefined) return "progress_dropped";
    if (!this.awaitsAnswerFrom(progress.commandId, senderSessionId)) return "progress_dropped";
    this.progress.publish(progress);
    return "progress_relayed";
  }

  /** Handles an authorized `client.dataset_capture` request and refreshes the owning command's idle answer wait when accepted. */
  async handleDatasetCapture(sessionId: string, clientId: string, payload: unknown): Promise<ClientGatewayDatasetCaptureAck> {
    const ack = await this.captures.handle(sessionId, clientId, payload);
    if (ack.ok) this.refreshAnswerWait(ack.commandId, sessionId);
    return ack;
  }

  /** Re-arms the idle answer wait of a sent command still awaiting its answer from `sessionId`. */
  refreshAnswerWait(commandId: string, sessionId: string): boolean {
    if (this.closed) return false;
    if (this.durable.has(commandId)) return this.durable.refreshAnswerWait(commandId, sessionId);
    if (!this.sent.has(commandId)) return false;
    const pending = this.pending.get(commandId);
    if (!pending || pending.sessionId !== sessionId) return false;
    return pending.refresh();
  }

  /** Whether `commandId` was sent to `sessionId` and still waits for its answer. */
  awaitsAnswerFrom(commandId: string, sessionId: string): boolean {
    return this.durable.has(commandId) ? this.durable.awaitsAnswerFrom(commandId, sessionId) : this.pending.get(commandId)?.sessionId === sessionId;
  }

  /** Listens for results that arrive after Core stopped waiting for their command. */
  onLateActionResult(listener: ClientGatewayLateActionResultListener): () => void {
    return this.history.onLate(listener);
  }

  isDurableCommand(commandId: string): boolean { return this.durable.has(commandId); }
  async close(): Promise<void> {
    this.closed = true;
    this.retirement.stopRetiring();
    this.reconciler.abandonAll();
    for (const [commandId, pending] of this.pending) {
      pending.timeout.cancel();
      this.closeCommand(commandId, "closed");
      const result: ClientGatewayActionResult = { commandId, status: "unknown", message: "Client gateway closed before an answer." };
      this.trace.synthesized(commandId, "server.execute_action", { outcome: "gateway_closed", result });
      pending.resolve(result);
    }
    this.pending.clear();
    this.sent.clear();
    await this.captures.releaseGrants();
    await this.durable.drain();
    if (this.captureCleanupErrors.length) throw new AggregateError(this.captureCleanupErrors, "capture.cleanup_failed");
  }

  /**
   * The wait for a command's answer ran out. Before calling it timed out, the
   * client it went to is asked what became of it, by command id: its kept
   * result settles the command as if it had arrived, `not_seen` settles it as a
   * failure that did nothing, and `running` (after one more wait), `unknown` or
   * no client to ask leave it `timed_out`, whether its act can last or not
   * (`./command-reconcile/`). The command stays pending meanwhile, so its own
   * answer, arriving late, still wins.
   */
  private async answerNeverCame(commandId: string, waitMs: number, timers: ClientGatewayTimerSource | undefined): Promise<void> {
    const pending = this.pending.get(commandId);
    if (!pending || !pending.markReconciling()) return;
    const answer = await this.reconcileWith(commandId, timers);
    if (this.pending.get(commandId) !== pending) return;
    pending.timeout.cancel();
    this.pending.delete(commandId);
    this.sent.delete(commandId);
    await this.captures.releaseGrants(commandId);
    const result = clientGatewayReconciledResult(commandId, answer, waitMs);
    this.closeCommand(commandId, result.status === "timed_out" ? "timed_out" : "settled");
    if (answer) this.audit.record("command.reconciled", "A command whose answer never came was settled from what its client said became of it.", { sessionId: pending.sessionId, commandId, state: answer.state, status: result.status });
    this.trace.synthesized(commandId, "server.execute_action", { outcome: "answer_never_came", reconcileState: answer?.state ?? null, waitMs, result });
    pending.resolve(result);
  }

  /** A durable command's answer never came: its client is asked, as for any command, before its ledger entry is called unknown (`./command-ledger/dispatch.ts`). */
  private async reconcileDurable(commandId: string, timers: ClientGatewayTimerSource | undefined): Promise<ClientGatewayReconcileAnswer | undefined> {
    const answer = await this.reconcileWith(commandId, timers);
    if (answer) this.audit.record("command.reconciled", "A durable command whose answer never came was asked about by command id before its outcome was decided.", { commandId, state: answer.state, durable: true });
    return answer;
  }

  private executeDurable(sessionId: string, command: ClientGatewayActionCommand, options: ClientGatewayDurableActionOptions): ClientGatewayDurableActionResponse {
    // Across a channel scope: thrown before anything is claimed, as a refused host lease is (`./command-ledger/dispatch.ts`).
    const target = this.sessions.get(sessionId);
    const crossing = target ? this.channelCrossing(target) : undefined;
    if (crossing) {
      this.auditChannelRefusal({ sessionId, kind: "durable_action", actionType: command?.actionType, code: crossing });
      this.trace.synthesized(null, "server.execute_action", { outcome: "refused_unsent", code: crossing, sessionId, durable: true });
      throw new ClientGatewayChannelScopeRefusedError(crossing, `durable_command.${crossing}`);
    }
    const response = this.durable.execute(sessionId, command, options);
    const owner = ClientGatewayCommandContext.owner(options.context);
    const session = this.sessions.require(sessionId);
    this.openCommand({ commandId: response.commandId, sessionId, client: clientGatewayCommandClient(session), actionType: command.actionType, durable: true, owner: { projectId: owner.projectId, runId: owner.runId } }, command, session);
    void response.result.then(
      (outcome) => this.closeCommand(response.commandId, outcome.status === "outcome_unknown" ? "uncertain" : "settled"),
      () => {
        // best-effort: the dispatching caller is handed this rejection itself; here it only closes the command's record.
        this.closeCommand(response.commandId, "uncertain");
      }
    );
    return response;
  }

  /** A command refused over its host lease: never sent nor remembered as sent, answered at once with the client's own failure for it. */
  private refuseForLease(input: { sessionId: string; session: ClientGatewaySession; commandId: string; command: ClientGatewayActionCommand; code: ClientGatewayHostLeaseRefusalCode }): ClientGatewayActionResponse {
    const message = this.transport.message("server.execute_action", { ...input.command, commandId: input.commandId }, input.session);
    this.audit.record("command.host_lease_refused", "An action command was refused before it was sent: its host lease was not current.", { sessionId: input.sessionId, commandId: input.commandId, actionType: input.command.actionType, code: input.code });
    const result = clientGatewayHostLeaseRefusal(input.commandId, input.code);
    this.trace.synthesized(input.commandId, "server.execute_action", { outcome: "refused_unsent", code: input.code, message, result });
    return { commandId: input.commandId, message, result: Promise.resolve(result) };
  }

  /** The timer source of the dispatching channel scope, or nothing: the gateway's own waits (every live command). */
  private scopeTimers(): ClientGatewayTimerSource | undefined {
    return this.channelScope?.timers?.();
  }

  /** Why `session` may not be sent to from the dispatching channel scope, or nothing when it may. */
  private channelCrossing(session: InternalSession): ClientGatewayChannelScopeRefusalCode | undefined {
    return clientGatewayChannelScopeAdmission(session.channelScope, this.channelScope?.current());
  }

  /** A command refused across a channel scope: never sent nor remembered as sent, answered at once with a failure that did nothing. */
  private refuseForChannel(input: { sessionId: string; session: ClientGatewaySession; commandId: string; command: ClientGatewayActionCommand; code: ClientGatewayChannelScopeRefusalCode }): ClientGatewayActionResponse {
    const message = this.transport.message("server.execute_action", { ...input.command, commandId: input.commandId }, input.session);
    this.auditChannelRefusal({ sessionId: input.sessionId, kind: "action", commandId: input.commandId, actionType: input.command.actionType, code: input.code });
    const result = clientGatewayChannelScopeRefusal(input.commandId, input.code);
    this.trace.synthesized(input.commandId, "server.execute_action", { outcome: "refused_unsent", code: input.code, message, result });
    return { commandId: input.commandId, message, result: Promise.resolve(result) };
  }

  private auditChannelRefusal(input: { sessionId: string; kind: string; code: ClientGatewayChannelScopeRefusalCode; commandId?: string; actionType?: string | undefined }): void {
    this.audit.record("command.channel_scope_refused", "A command was refused before it was sent: its target session is across the dispatching channel scope.", {
      sessionId: input.sessionId,
      kind: input.kind,
      code: input.code,
      ...(input.commandId !== undefined ? { commandId: input.commandId } : {}),
      ...(typeof input.actionType === "string" ? { actionType: input.actionType } : {})
    });
  }

  private async settleLate(senderSessionId: string, reading: ClientGatewayActionResultReading): Promise<ClientGatewayResultDisposition> {
    const sender = this.sessions.require(senderSessionId);
    const intake = this.history.intake({ sessionId: senderSessionId, client: clientGatewayCommandClient(sender) }, reading);
    if (intake.kind !== "late") return "unknown_command";
    this.audit.record("command.late_result", "An action result arrived after Core stopped waiting for its command; it was kept as evidence and not applied.", lateAuditFields(intake.late));
    const failures = await this.history.publish(intake.late);
    if (failures.length) this.audit.record("command.late_result_unrecorded", "A late action result could not be put on its run's evidence.", { commandId: intake.late.commandId, failures: failures.length });
    return "late";
  }

  private readOwner(): ReturnType<NonNullable<ClientGatewayServiceOptions["commandOwner"]>> {
    return this.commandOwner?.();
  }

  async sendPing(sessionId: string): Promise<void> {
    const session = this.sessions.require(sessionId);
    await this.transport.send(sessionId, this.transport.message("server.ping", { nonce: this.config.createId("nonce") }, session));
  }

  /** Sends a disposable, non-blocking advisory prepare hint straight to the session socket. Never throws or queues. */
  sendPrepareHint(sessionId: string, hint: EnvironmentPrepareHint): boolean {
    if (this.closed) return false;
    const session = this.sessions.get(sessionId);
    if (!session || session.disconnectedAt !== undefined || session.status !== "ready") return false;
    if (this.channelCrossing(session)) return false;
    return this.transport.sendUnqueued(session, this.transport.message("server.prepare_hint", hint, session));
  }

  async sendError(sessionId: string, input: { message: string; code?: string; metadata?: JsonObject }): Promise<void> {
    const session = this.sessions.require(sessionId);
    await this.transport.send(sessionId, this.transport.message("server.error", {
      message: input.message,
      ...(input.code !== undefined ? { code: input.code } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {})
    }, session));
    this.audit.record(input.code ?? "client.error", input.message, { sessionId, ...(input.metadata ?? {}) });
  }

  markActiveRecording(sessionId: string, input: { recordingId: string; projectId?: string | null }): void {
    const session = this.sessions.requireReady(sessionId);
    session.activeRecordingId = input.recordingId;
    if (input.projectId !== undefined) session.projectId = input.projectId;
  }
}

function lateAuditFields(late: ClientGatewayLateActionResult): JsonObject {
  return {
    commandId: late.commandId,
    closedAs: late.closedAs,
    status: late.status,
    reportedStatus: late.reportedStatus,
    interrupted: late.interrupted,
    ...(late.owner ? { projectId: late.owner.projectId, runId: late.owner.runId } : {})
  };
}
