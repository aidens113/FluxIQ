import { withoutEnvironmentSecretValues } from "@fluxiq/contracts/environment-nodes";
import { requiredRecordingDescription } from "../../../framework/automation-service/service/instruction-led/index.ts";
import type {
  ClientGatewayActionCommand,
  ClientGatewayActionResult,
  ClientGatewayEvent,
  ClientGatewayRecordingEvent,
  ClientGatewaySession,
  ClientGatewayStartRecordingRequest,
  ClientGatewayStopRecordingRequest,
  ClientGatewaySnapshot
} from "../../../client-gateway/index.ts";
import { ClientGatewayService } from "../../../client-gateway/index.ts";
import { ClientGatewayCommandOutcome, type ClientGatewayDurableActionOptions, type ClientGatewayDurableDispatchResult } from "../../../client-gateway/service/command-ledger/index.ts";
import type { JsonObject } from "../../../core/index.ts";
import { createEnvelope, IoRegistry } from "../../../io/index.ts";
import type { ActionChannelDescriptor, EnvironmentDescriptor, SourceDescriptor, StateSnapshot } from "../../../flows/authoring/model/index.ts";
import { AutomationStudioIoRecorder } from "../io-bridge.ts";
import type { AutomationStudioService } from "../../../framework/automation-service/service.ts";
import { automationStudioActionSender } from "./action-sender.ts";
import { ClientRecordingWriteOrder } from "./client-recording-write-order.ts";
import { type DiscardedClientMessage, discardedClientMessageSummary } from "./discarded-message.ts";
import { emptyClientStateSnapshot } from "./empty-client-state.ts";
import { ClientRecordingOwners } from "./recording-owners.ts";
import { parseRequestedProjectId } from "./requested-project-id.ts";
import { type ClientRecordingContextProvider, resolveClientRecordingContext } from "./resolve-recording-context.ts";

export type { ClientRecordingContext, ClientRecordingContextProvider } from "./resolve-recording-context.ts";

export type AutomationStudioClientGatewayBridgeOptions = {
  gateway: ClientGatewayService;
  automationStudio: AutomationStudioService;
  io?: IoRegistry;
  clientRecordingContextProvider?: ClientRecordingContextProvider;
  stopDrainMs?: number;
};

export type StartClientRecordingInput = {
  description?: string;
  sessionId: string;
  projectId?: string | null;
  taskId?: string;
  recordingId?: string;
  domainId?: string | null;
  metadata?: JsonObject;
};

type RecordingAppendQueueItem = {
  projectId?: string | null;
  recordingId: string;
  entry: Parameters<AutomationStudioService["appendRecordingEvent"]>[0]["entry"];
  sender: ClientMessageSender;
};

/**
 * What became of the recording a client last wrote to — finalized here, or refused at
 * its start and so never given `finalizedAt` — kept so a message meant for it is named.
 */
type ClosedClientRecording = {
  recordingId?: string;
  projectId?: string | null;
  domainId?: string | null;
  finalizedAt?: number;
  discardedEvents: number;
  discardedActions: number;
  reported: boolean;
};

/** A message on its way into a recording, and the session that sent it. */
type ClientMessageSender = { session: ClientGatewaySession; message: DiscardedClientMessage };

/** The recording a client is writing to, as far as the bridge knows it. */
type ClientRecordingRef = { projectId?: string | null; recordingId: string; domainId?: string | null };

/** Owner keys remembered after their recording closed. One entry per client. */
const CLOSED_RECORDING_MEMORY = 32;

export class AutomationStudioClientGatewayBridge {
  private readonly gateway: ClientGatewayService;
  private readonly automationStudio: AutomationStudioService;
  private readonly stopDrainMs: number;
  private readonly activeRecordings = new Map<string, { projectId?: string | null; recordingId: string; domainId?: string | null }>();
  // An entry queued while its recording was open can reach the service after Stop
  // finalized it, whether a timer or a caller started the write.
  private readonly writeOrder = new ClientRecordingWriteOrder<RecordingAppendQueueItem>((recording, items) => this.appendOrDiscard(recording, items.map((item) => item.sender), () => this.automationStudio.appendRecordingEvents({ ...recording, entries: items.map((item) => item.entry) })), (owner, error) => this.gateway.recordTransportEvent("recording.entries_not_written", "What a client sent for its recording could not be written to it.", { owner, error: error instanceof Error ? error.name : typeof error }));
  private readonly closedRecordings = new Map<string, ClosedClientRecording>();
  private readonly pendingStarts = new Map<string, PendingClientStart>();
  private clientRecordingContextProvider: ClientRecordingContextProvider | undefined;
  private io: IoRegistry | undefined;
  private readonly owners: ClientRecordingOwners;

  constructor(options: AutomationStudioClientGatewayBridgeOptions) {
    this.gateway = options.gateway;
    this.automationStudio = options.automationStudio;
    this.owners = new ClientRecordingOwners(this.gateway, this.automationStudio);
    this.stopDrainMs = Math.max(0, options.stopDrainMs ?? 250);
    this.io = options.io;
    this.clientRecordingContextProvider = options.clientRecordingContextProvider;
    this.gateway.onEvent((event) => this.handleGatewayEvent(event));
  }

  setClientRecordingContextProvider(provider: ClientRecordingContextProvider | undefined): void {
    this.clientRecordingContextProvider = provider;
  }

  /** Binds importer-registered inputs so gateway events can enter the IO pipeline. */
  bindIoRegistry(io: IoRegistry | undefined): this {
    this.io = io;
    return this;
  }

  async startRecording(input: StartClientRecordingInput) {
    requiredRecordingDescription(input.description);
    // A recording is a person's demonstration; a channel-scoped session replays or scripts a client, so nothing it does is one.
    if (this.gateway.isScopedSession(input.sessionId)) throw new Error("recording.scoped_session_refused");
    const session = this.session(input.sessionId);
    // Taken before the first await: what the client sent before this start never lands in its recording.
    const received = this.writeOrder.settled(this.owners.keyOf(session));
    const recordingId = input.recordingId ?? `client.${session.clientId}.${Date.now()}`;
    const projectId = input.projectId ?? session.projectId;
    const domainId = input.domainId ?? stringMetadataValue(session.metadata, "domainId") ?? null;
    const actionTypes = session.capabilities.flatMap((capability) => capability.actionTypes ?? []);
    await received;
    const recording = await this.automationStudio.createRecording({
      ...(projectId !== undefined ? { projectId } : {}),
      recordingId,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      environment: {
        id: `client.${session.clientId}`,
        label: session.name,
        kind: session.clientType,
        domainId,
        capabilities: session.capabilities.map((capability) => capability.id),
        metadata: compactJsonObject({ sessionId: session.sessionId, ...(session.version ? { version: session.version } : {}), ...(session.metadata ?? {}) })
      },
      sources: [
        {
          id: `client.${session.clientId}.events`,
          label: `${session.name} events`,
          kind: "event",
          metadata: { sessionId: session.sessionId, clientType: session.clientType }
        },
        {
          id: `client.${session.clientId}.observations`,
          label: `${session.name} observations`,
          kind: "observation",
          metadata: { sessionId: session.sessionId, clientType: session.clientType }
        }
      ],
      actionChannels: [
        {
          id: `client.${session.clientId}.actions`,
          label: `${session.name} action channel`,
          actionTypes,
          capabilities: session.capabilities.map((capability) => capability.id),
          metadata: { sessionId: session.sessionId, clientType: session.clientType }
        }
      ],
      initialState: emptyClientStateSnapshot(session),
      // The client the recording is made on is its owner, as for one the client starts itself: it may stop it.
      metadata: { createdFrom: "client-gateway", sessionId: session.sessionId, clientId: session.clientId, clientName: session.name, ...(input.metadata ?? {}), ...this.owners.mark(session) }
    });
    this.activeRecordings.set(this.owners.keyOf(session), { ...(projectId !== undefined ? { projectId } : {}), recordingId, domainId });
    this.closedRecordings.delete(this.owners.keyOf(session));
    await this.gateway.startRecording(session.sessionId, {
      recordingId,
      ...(projectId !== undefined ? { projectId } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      ...(domainId ? { domainId } : {})
    });
    return recording;
  }

  async stopRecording(sessionId: string) {
    const session = this.session(sessionId);
    const ownerKey = this.owners.keyOf(session);
    const active = this.activeRecordings.get(ownerKey);
    await this.gateway.stopRecording(sessionId, active?.recordingId);
    if (!active) return null;
    await delay(this.stopDrainMs);
    await this.writeOrder.settled(ownerKey);
    await this.writeOrder.flush(ownerKey);
    const recording = await this.automationStudio.finalizeRecording({ ...(active.projectId !== undefined ? { projectId: active.projectId } : {}), recordingId: active.recordingId });
    // Only the recording this Stop stopped: one started while it drained stays open.
    if (this.activeRecordings.get(ownerKey)?.recordingId === active.recordingId) this.activeRecordings.delete(ownerKey);
    this.rememberClosedRecording(ownerKey, {
      recordingId: active.recordingId,
      ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
      ...(active.domainId !== undefined ? { domainId: active.domainId } : {})
    });

    return recording;
  }

  /** Sends one command and keeps the client's answer in the open recording. What the gateway refuses to take at all is thrown here and now, before anything was sent; what goes wrong from then on rejects. */
  executeAction(sessionId: string, command: ClientGatewayActionCommand): Promise<ClientGatewayActionResult>;
  executeAction(sessionId: string, command: ClientGatewayActionCommand, options: ClientGatewayDurableActionOptions): Promise<ClientGatewayDurableDispatchResult<ClientGatewayActionResult>>;
  executeAction(sessionId: string, command: ClientGatewayActionCommand, options?: ClientGatewayDurableActionOptions): Promise<ClientGatewayActionResult | ClientGatewayDurableDispatchResult<ClientGatewayActionResult>> {
    const sender = automationStudioActionSender(this.gateway, sessionId);
    if (arguments.length < 3) return this.gateway.executeAction(sessionId, command).result.then((result) => this.kept(sender, command, result));
    return this.gateway.executeAction(sessionId, command, options!).result.then(async (outcome) => {
      if (outcome.status !== "completed") return outcome;
      try { await this.kept(sender, command, outcome.result); } catch (error) { await ClientGatewayCommandOutcome.stop(options!.context, "bridge.capture_failed"); throw error; }
      return outcome;
    });
  }

  /** Keeps `result` in its sender's open recording; with no sender (a channel-scoped session, `./action-sender.ts`) it is never taken in. */
  private async kept(sender: ClientGatewaySession | undefined, command: ClientGatewayActionCommand, result: ClientGatewayActionResult): Promise<ClientGatewayActionResult> {
    if (sender !== undefined) await this.appendActionResult(sender, command, result);
    return result;
  }

  private async handleGatewayEvent(received: ClientGatewayEvent): Promise<void> {
    // Nothing recorded holds an environment node's secret value, however the event arrived (names kept).
    const event = withoutEnvironmentSecretValues(received);
    // Replayed or scripted data from a channel-scoped session never becomes a recording or a recording entry.
    if (this.gateway.isScopedSession(event.session.sessionId)) return;
    if (event.type === "client.start_recording") {
      await this.startRecordingFromClient(event.session, event.message.payload);
      return;
    }
    if (event.type === "session.ready" || event.type === "session.disconnected" || event.type === "client.action_result") return;
    // Read as the message arrives: only a start received before it holds it.
    const started = this.awaitClientStart(event.session, event.type === "client.stop_recording" ? event.message.payload.recordingId : undefined);
    if (event.type === "client.stop_recording") {
      await started;
      await this.stopRecordingFromClient(event.session, event.message.payload);
      return;
    }
    // Queued before the first await, so the client's messages are stored in the order they arrived.
    const message: ClientRecordingMessageEvent = event;
    await this.writeOrder.run(this.owners.keyOf(event.session), async () => {
      await started;
      await this.storeClientMessage(message);
    });
  }

  private async storeClientMessage(event: ClientRecordingMessageEvent): Promise<void> {
    if (event.type === "client.recording_entry") {
      const active = this.activeRecordings.get(this.owners.keyOf(event.session));
      const entry = event.message.payload.entry as { type?: unknown } | undefined;
      const message: DiscardedClientMessage = {
        kind: "recording entry",
        label: typeof entry?.type === "string" ? entry.type : "unknown",
        recordingId: event.message.payload.recordingId,
        executable: entry?.type === "action"
      };
      const entryProject = parseRequestedProjectId(event.message.payload.projectId);
      if (!active || event.message.payload.recordingId !== active.recordingId || !entryProject.ok || (entryProject.projectId !== undefined && entryProject.projectId !== active.projectId)) {
        this.noteDiscardedClientMessage(event.session, message);
        return;
      }
      this.writeOrder.enqueue(this.owners.keyOf(event.session), {
        ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
        recordingId: active.recordingId,
        entry: event.message.payload.entry as unknown as Parameters<AutomationStudioService["appendRecordingEvent"]>[0]["entry"],
        sender: { session: event.session, message }
      });
      return;
    }
    if (event.type === "client.recording_event") {
      await this.appendRecordingEvent(event.session, event.message.payload, event.message.id);
      return;
    }
    if (event.type === "client.snapshot") {
      await this.appendSnapshot(event.session, event.message.payload, event.message.id);
      return;
    }
    if (event.type === "client.state_update") {
      await this.appendStateUpdate(event.session, event.message.payload as JsonObject, event.message.id);
      return;
    }
    if (event.type === "client.error") {
      const active = this.activeRecordings.get(this.owners.keyOf(event.session));
      if (!active) return;
      await this.writeOrder.flush(this.owners.keyOf(event.session));
      await this.appendOrDiscard(active, [{ session: event.session, message: { kind: "error", label: "marker", executable: false } }], () => this.automationStudio.appendRecordingEvent({
        ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
        recordingId: active.recordingId,
        entry: {
          type: "marker",
          label: `Client error: ${event.message.payload.message}`,
          ...(event.message.timestamp !== undefined ? { timestamp: event.message.timestamp } : {}),
          sourceId: `client.${event.session.clientId}.events`,
          metadata: compactJsonObject({ ...(event.message.payload.code ? { code: event.message.payload.code } : {}), ...(event.message.payload.metadata ?? {}) })
        }
      }));
    }
  }

  /**
   * Registered before its first await, so later messages from the client wait for it; a
   * start refused or thrown is remembered, so what waited is discarded under its id.
   */
  private async startRecordingFromClient(session: ClientGatewaySession, input: ClientGatewayStartRecordingRequest) {
    const ownerKey = this.owners.keyOf(session);
    const previous = this.pendingStarts.get(ownerKey);
    let settle = () => {};
    const pending: PendingClientStart = { recordingId: input.recordingId, stopRequested: false, settled: new Promise<void>((resolve) => { settle = resolve; }) };
    this.pendingStarts.set(ownerKey, pending);
    // Taken before the first await: what the client sent before this start never lands in its recording.
    const received = this.writeOrder.settled(ownerKey);
    try {
      await previous?.settled;
      await received;
      return await this.openClientRecording(session, input, pending);
    } finally {
      const closedProject = parseRequestedProjectId(input.projectId);
      if (this.activeRecordings.get(ownerKey)?.recordingId !== input.recordingId) this.rememberClosedRecording(ownerKey, { recordingId: input.recordingId, ...(closedProject.ok && closedProject.projectId !== undefined ? { projectId: closedProject.projectId } : {}) }, false);
      if (this.pendingStarts.get(ownerKey) === pending) this.pendingStarts.delete(ownerKey);
      settle();
    }
  }

  /**
   * Holds a message until its client's start settles, so it meets the recording that start
   * opens or its refusal: the WebSocket host handles one socket's messages concurrently.
   * A Stop for that recording also withdraws the start's acknowledgement.
   */
  private async awaitClientStart(session: ClientGatewaySession, stoppingRecordingId: string | undefined): Promise<void> {
    const pending = this.pendingStarts.get(this.owners.keyOf(session));
    if (!pending) return;
    if (stoppingRecordingId === pending.recordingId) pending.stopRequested = true;
    await pending.settled;
  }

  private async openClientRecording(session: ClientGatewaySession, input: ClientGatewayStartRecordingRequest, pending: PendingClientStart) {
    const ownerKey = this.owners.keyOf(session);
    const open = this.activeRecordings.get(ownerKey);
    // A start this client already made, asked again (its answer was lost to a dropped connection): answered the same way, nothing made twice.
    const requestedProject = parseRequestedProjectId(input.projectId);
    if (open?.recordingId === input.recordingId) {
      if (!requestedProject.ok || (requestedProject.projectId !== undefined && requestedProject.projectId !== open.projectId)) {
        await this.gateway.sendError(session.sessionId, {
          code: "recording.project_context_mismatch",
          message: "Recording cannot start because the requested project does not match the open recording.",
          metadata: { recordingId: input.recordingId, ...(requestedProject.ok && requestedProject.projectId !== undefined ? { requestedProjectId: requestedProject.projectId } : {}) }
        });
        return null;
      }
      await this.gateway.startRecording(session.sessionId, { recordingId: open.recordingId, ...(open.projectId !== undefined ? { projectId: open.projectId } : {}), ...(open.domainId ? { domainId: open.domainId } : {}) });
      return null;
    }
    // Every refusal names the recording it refuses, so the client that asked hears which of its starts it was.
    if (typeof input.description !== "string" || !input.description.trim() || input.description.trim().length > 4000) {
      await this.gateway.sendError(session.sessionId, { code: "recording.description_required", message: "Describe what this recording demonstrates before starting it.", metadata: { recordingId: input.recordingId } });
      return null;
    }
    const context = await resolveClientRecordingContext({ provider: this.clientRecordingContextProvider, session, request: input });
    if (!context.ok) {
      await this.gateway.sendError(session.sessionId, {
        message: context.message,
        code: context.code ?? "recording.project_required",
        metadata: { source: "automation-studio", clientId: session.clientId, clientName: session.name, ...(context.metadata ?? {}), recordingId: input.recordingId }
      });
      return null;
    }
    const domainId = input.domainId ?? stringMetadataValue(input.metadata, "domainId") ?? stringMetadataValue(session.metadata, "domainId") ?? null;
    const projectId = context.projectId;
    const taskId = input.taskId ?? context.taskId;
    const recording = await this.automationStudio.createRecording({
      projectId,
      recordingId: input.recordingId,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(taskId !== undefined ? { taskId } : {}),
      ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
      environment: input.environment
        ? input.environment as unknown as Partial<EnvironmentDescriptor>
        : {
            id: `client.${session.clientId}`,
            label: session.name,
            kind: session.clientType,
            domainId,
            capabilities: session.capabilities.map((capability) => capability.id),
            metadata: compactJsonObject({ sessionId: session.sessionId, ...(session.version ? { version: session.version } : {}), ...(session.metadata ?? {}) })
          },
      sources: input.sources as unknown as SourceDescriptor[] | undefined ?? [
        {
          id: `client.${session.clientId}.events`,
          label: `${session.name} events`,
          kind: "event",
          metadata: { sessionId: session.sessionId, clientType: session.clientType }
        },
        {
          id: `client.${session.clientId}.observations`,
          label: `${session.name} observations`,
          kind: "observation",
          metadata: { sessionId: session.sessionId, clientType: session.clientType }
        }
      ],
      actionChannels: input.actionChannels as unknown as ActionChannelDescriptor[] | undefined ?? [],
      initialState: input.initialState as unknown as StateSnapshot | undefined ?? emptyClientStateSnapshot(session),
      // `clientRecordingOwner` after the client's own metadata, which cannot name it: only the client that made a recording may stop it.
      metadata: compactJsonObject({ createdFrom: "client-gateway", sessionId: session.sessionId, clientId: session.clientId, clientName: session.name, ...(input.metadata ?? {}), ...this.owners.mark(session) })
    });
    this.activeRecordings.set(this.owners.keyOf(session), { projectId, recordingId: recording.recordingId, domainId });
    this.closedRecordings.delete(this.owners.keyOf(session));
    // Acknowledged only once open, and never to a client that has already sent Stop.
    const accepted = { recordingId: recording.recordingId, projectId, ...(taskId !== undefined ? { taskId } : {}), ...(domainId ? { domainId } : {}) };
    if (pending.stopRequested) this.gateway.markActiveRecording(session.sessionId, accepted);
    else await this.gateway.startRecording(session.sessionId, accepted);
    return recording;
  }

  /**
   * A client's own Stop: only for a recording this client made, its open one or one it made before (a Stop asked again
   * after its answer was lost). Once the recording is finished the client is told (`server.stop_recording` naming it),
   * so it may name the recording as evidence at once; not when a newer recording of the client opened meanwhile, which
   * the word could be taken to stop. A Stop that cannot be carried out is answered in words that name the recording.
   */
  private async stopRecordingFromClient(session: ClientGatewaySession, input: ClientGatewayStopRecordingRequest) {
    const ownerKey = this.owners.keyOf(session);
    const requestedProject = parseRequestedProjectId(input.projectId);
    if (!requestedProject.ok) {
      await this.gateway.sendError(session.sessionId, { code: requestedProject.code, message: requestedProject.message, metadata: { recordingId: input.recordingId } });
      return null;
    }
    const open = this.activeRecordings.get(ownerKey);
    const active = open?.recordingId === input.recordingId ? open : undefined;
    const projectMismatch = active !== undefined && requestedProject.projectId !== undefined && requestedProject.projectId !== active.projectId;
    const closed = this.closedRecordings.get(ownerKey);
    const projectId = active ? active.projectId : (requestedProject.projectId ?? (closed?.recordingId === input.recordingId ? closed.projectId : undefined));
    if (projectMismatch || (!active && !(await this.owners.made(ownerKey, input.recordingId, projectId)))) {
      await this.gateway.sendError(session.sessionId, { code: "recording.not_open_here", message: `This client has no recording ${input.recordingId} to stop.`, metadata: { recordingId: input.recordingId } });
      return null;
    }
    await delay(this.stopDrainMs);
    // A message received before the drain ended is stored, not discarded.
    await this.writeOrder.settled(ownerKey);
    await this.writeOrder.flush(ownerKey);
    let recording: Awaited<ReturnType<AutomationStudioService["finalizeRecording"]>>;
    try {
      recording = await this.automationStudio.finalizeRecording({
        ...(projectId !== undefined ? { projectId } : {}),
        recordingId: input.recordingId,
        ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {})
      });
    } catch (error) {
      // The client hears which of its stops failed, and the failure goes on to the gateway's own handling.
      await this.gateway.sendError(session.sessionId, { code: "recording.stop_failed", message: `Recording ${input.recordingId} could not be finished (${error instanceof Error ? error.name : "unknown error"}), so it is still open.`, metadata: { recordingId: input.recordingId } });
      throw error;
    }
    // Only the recording this Stop names: one started while it drained stays open.
    if (this.activeRecordings.get(ownerKey)?.recordingId === input.recordingId) this.activeRecordings.delete(ownerKey);
    this.rememberClosedRecording(ownerKey, {
      recordingId: input.recordingId,
      ...(projectId !== undefined ? { projectId } : {}),
      ...(active?.domainId !== undefined ? { domainId: active.domainId } : {})
    });
    if (!this.activeRecordings.has(ownerKey) && !this.pendingStarts.has(ownerKey)) await this.owners.tellFinished(session, input.recordingId);
    return recording;
  }

  private async appendRecordingEvent(session: ClientGatewaySession, event: ClientGatewayRecordingEvent, messageId: string): Promise<void> {
    const active = this.activeRecordings.get(this.owners.keyOf(session));
    // The recording this event belongs to is not open here: finalized, which is
    // immutable, or its start was refused. The event cannot be kept; the one thing
    // that must not happen is for it to disappear without anyone being told.
    if (!active) {
      this.noteDiscardedClientMessage(session, {
        kind: "recording event",
        label: event.eventType,
        recordingId: event.recordingId,
        ...(event.domainId !== undefined ? { domainId: event.domainId } : {}),
        inputId: stringMetadataValue(event.metadata, "inputId")
      });
      return;
    }
    await this.writeOrder.flush(this.owners.keyOf(session));
    const domainId = event.domainId ?? active.domainId ?? stringMetadataValue(event.metadata, "domainId");
    const inputId = stringMetadataValue(event.metadata, "inputId");
    if (domainId && inputId && await this.recordGatewayInput({
      active,
      domainId,
      inputId,
      payload: event.payload ?? compactJsonObject({ ...(event.target ? { target: event.target } : {}) }),
      ...(event.timestamp !== undefined ? { timestampMs: event.timestamp } : {}),
      sourceId: event.sourceId ?? `client.${session.clientId}.events`,
      messageId,
      metadata: compactJsonObject({ ...(event.metadata ?? {}), eventId: event.eventId }),
      sender: { session, message: { kind: "recording event", label: event.eventType, domainId, inputId } }
    })) return;
    if (domainId) {
      const result = await this.appendOrDiscard(active, [{ session, message: { kind: "recording event", label: event.eventType, domainId, inputId } }], () => this.automationStudio.appendRecordingDomainEvent({
        ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
        recordingId: active.recordingId,
        domainId,
        eventType: event.eventType,
        ...(event.eventId !== undefined ? { eventId: event.eventId } : {}),
        ...(event.timestamp !== undefined ? { timestamp: event.timestamp } : {}),
        sourceId: event.sourceId ?? `client.${session.clientId}.events`,
        ...(event.target !== undefined ? { target: event.target } : {}),
        ...(event.payload !== undefined ? { payload: event.payload } : {}),
        metadata: compactJsonObject({
          clientGatewayMessageId: messageId,
          clientId: session.clientId,
          ...(event.metadata ?? {})
        })
      }));
      if (result && !result.accepted) {
        const message = result.issues.map((issue) => issue.path ? `${issue.path}: ${issue.message}` : issue.message).join("; ");
        await this.reportRejectedRecordingEvent(session, event, messageId, message || `Recording event ${domainId}.${event.eventType} was rejected.`);
      }
      return;
    }
    await this.reportRejectedRecordingEvent(session, event, messageId, "Recording event domainId is required.");
  }

  private async reportRejectedRecordingEvent(
    session: ClientGatewaySession,
    event: ClientGatewayRecordingEvent,
    messageId: string,
    reason: string
  ): Promise<void> {
    await this.gateway.sendError(session.sessionId, {
      message: reason,
      code: "recording.event_rejected",
      metadata: compactJsonObject({
        source: "automation-studio",
        clientGatewayMessageId: messageId,
        clientId: session.clientId,
        eventType: event.eventType,
        ...(event.eventId !== undefined ? { eventId: event.eventId } : {}),
        ...(event.domainId !== undefined ? { domainId: event.domainId } : {}),
        ...(event.metadata !== undefined ? { clientMetadata: event.metadata } : {})
      })
    });
  }

  /**
   * Remembers a recording the bridge has just finalized, or a client start it did
   * not open (`finalized` false). Only the last one per client is kept, and only
   * so a message arriving moments later can name the recording it was meant for.
   */
  private rememberClosedRecording(ownerKey: string, closed: { recordingId: string; projectId?: string | null; domainId?: string | null }, finalized = true): void {
    // A message that lost the race to finalization remembers the recording
    // first; closing it afterwards must keep that message's count.
    if (this.closedRecordings.get(ownerKey)?.recordingId === closed.recordingId) return;
    this.closedRecordings.delete(ownerKey);
    while (this.closedRecordings.size >= CLOSED_RECORDING_MEMORY) {
      const oldest = this.closedRecordings.keys().next();
      if (oldest.done) break;
      this.closedRecordings.delete(oldest.value);
    }
    this.closedRecordings.set(ownerKey, { ...closed, ...(finalized ? { finalizedAt: Date.now() } : {}), discardedEvents: 0, discardedActions: 0, reported: false });
  }

  /**
   * Counts a client message the bridge had to throw away, and puts it in the
   * gateway audit log where an operator can see it.
   *
   * Every discarded executable action is reported, because each one is a piece
   * of the user's work that the client thinks was recorded and Core does not
   * have. Evidence — snapshots, state, observations — is reported once per
   * closed recording and counted thereafter: a page unloading after Stop
   * legitimately emits a trail of it, and an entry per event would train the
   * reader to ignore all of them.
   */
  private noteDiscardedClientMessage(session: ClientGatewaySession, discarded: DiscardedClientMessage): void {
    const ownerKey = this.owners.keyOf(session);
    const closed = this.closedRecordings.get(ownerKey) ?? { discardedEvents: 0, discardedActions: 0, reported: false };
    this.closedRecordings.set(ownerKey, closed);
    const executable = discarded.executable ?? this.isExecutableActionInput(discarded.domainId ?? closed.domainId, discarded.inputId);
    closed.discardedEvents += 1;
    if (executable) closed.discardedActions += 1;
    if (closed.reported && !executable) return;
    closed.reported = true;
    const recordingId = discarded.recordingId ?? closed.recordingId;
    const remembered = recordingId === closed.recordingId;
    const sinceFinalizedMs = !remembered || closed.finalizedAt === undefined ? undefined : Math.max(0, Date.now() - closed.finalizedAt);
    this.gateway.recordAuditEvent({
      type: executable ? "recording.action_discarded" : "recording.event_discarded",
      message: discardedClientMessageSummary(discarded, recordingId, executable, sinceFinalizedMs),
      sessionId: session.sessionId,
      metadata: compactJsonObject({
        source: "automation-studio",
        clientId: session.clientId,
        clientName: session.name,
        recordingId,
        projectId: remembered ? closed.projectId : undefined,
        eventType: discarded.label,
        inputId: discarded.inputId,
        domainId: discarded.domainId ?? closed.domainId ?? undefined,
        executable,
        discardedEvents: closed.discardedEvents,
        discardedActions: closed.discardedActions,
        sinceFinalizedMs
      })
    });
  }

  /**
   * Whether the discarded message would have become an executable action entry
   * rather than evidence. An unregistered or unmapped input reads as evidence,
   * so an unknown message is reported quietly rather than as lost work.
   */
  private isExecutableActionInput(domainId: string | null | undefined, inputId: string | undefined): boolean {
    if (!domainId || !inputId) return false;
    return (this.io?.getInput(domainId, inputId)?.definition.role ?? "state") === "action";
  }

  /**
   * Runs an append to a client's recording, and reports the messages it carried
   * as discarded when the recording turns out to have been finalized while they
   * were on their way. Returns undefined for a discard.
   *
   * Stop finalizes a recording before it closes it here, so for that moment a
   * late message still finds the recording open and the service refuses its
   * append. Letting the refusal escape fails the gateway receive; the WebSocket
   * host then answers `gateway.receive_failed`, which a client reads as a failed
   * connection. The message merely arrived late, so it is counted exactly like
   * one arriving a moment later. Any other failure still propagates.
   *
   * The service refuses with a plain `Error` carrying no code, so the refusal is
   * recognised by re-reading `endedAt` — the condition the service tests before
   * refusing, never cleared once set — rather than by matching the message.
   */
  private async appendOrDiscard<T>(recording: ClientRecordingRef, senders: readonly ClientMessageSender[], append: () => Promise<T>): Promise<T | undefined> {
    try {
      return await append();
    } catch (error) {
      if (!await this.isFinalized(recording)) throw error;
      for (const { session, message } of senders) {
        const ownerKey = this.owners.keyOf(session);
        const active = this.activeRecordings.get(ownerKey);
        this.rememberClosedRecording(ownerKey, active?.recordingId === recording.recordingId ? active : recording);
        this.noteDiscardedClientMessage(session, message);
      }
      return undefined;
    }
  }

  private async isFinalized(recording: ClientRecordingRef): Promise<boolean> {
    const stored = await this.automationStudio.getRecordingSession(recording.recordingId, recording.projectId).catch(() => undefined);
    return stored?.endedAt !== undefined;
  }

  private async appendSnapshot(session: ClientGatewaySession, snapshot: ClientGatewaySnapshot, messageId: string): Promise<void> {
    const active = this.activeRecordings.get(this.owners.keyOf(session));
    if (!active) return this.noteDiscardedClientMessage(session, { kind: "snapshot", label: `client.${snapshot.kind}_snapshot`, executable: false });
    if (snapshot.kind === "state" && snapshot.state) {
      this.writeOrder.enqueue(this.owners.keyOf(session), {
        ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
        recordingId: active.recordingId,
        entry: {
          type: "observation",
          observationType: "client.state_snapshot",
          ...(snapshot.timestamp !== undefined ? { timestamp: snapshot.timestamp } : {}),
          sourceId: `client.${session.clientId}.observations`,
          correlationId: snapshot.snapshotId ?? messageId,
          payload: compactJsonObject({ state: snapshot.state, ...(snapshot.metadata !== undefined ? { metadata: snapshot.metadata } : {}) })
        },
        sender: { session, message: { kind: "snapshot", label: "client.state_snapshot", executable: false } }
      });
      return;
    }
    this.writeOrder.enqueue(this.owners.keyOf(session), {
      ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
      recordingId: active.recordingId,
      entry: {
        type: "observation",
        observationType: `client.${snapshot.kind}_snapshot`,
        ...(snapshot.timestamp !== undefined ? { timestamp: snapshot.timestamp } : {}),
        sourceId: `client.${session.clientId}.observations`,
        correlationId: snapshot.snapshotId ?? messageId,
        payload: compactJsonObject({
          ...(snapshot.payload !== undefined ? { payload: snapshot.payload } : {}),
          ...(snapshot.metadata !== undefined ? { metadata: snapshot.metadata } : {})
        })
      },
      sender: { session, message: { kind: "snapshot", label: `client.${snapshot.kind}_snapshot`, executable: false } }
    });
  }

  private async appendStateUpdate(session: ClientGatewaySession, stateUpdate: JsonObject, messageId: string): Promise<void> {
    const active = this.activeRecordings.get(this.owners.keyOf(session));
    if (!active) {
      // One that says its client is not recording is page state, not lost evidence.
      if (stateUpdate.recording !== false) this.noteDiscardedClientMessage(session, { kind: "state update", label: "client.state_update", domainId: stringMetadataValue(stateUpdate.metadata as JsonObject | undefined, "domainId") ?? null, inputId: stringMetadataValue(stateUpdate.metadata as JsonObject | undefined, "inputId") });
      return;
    }
    const domainId = active.domainId ?? stringMetadataValue(stateUpdate.metadata as JsonObject | undefined, "domainId");
    const inputId = stringMetadataValue(stateUpdate.metadata as JsonObject | undefined, "inputId");
    if (domainId && inputId) {
      await this.writeOrder.flush(this.owners.keyOf(session));
      if (await this.recordGatewayInput({
        active,
        domainId,
        inputId,
        payload: stateUpdate.state && typeof stateUpdate.state === "object" && !Array.isArray(stateUpdate.state) ? stateUpdate.state as JsonObject : stateUpdate,
        sourceId: `client.${session.clientId}.observations`,
        messageId,
        ...(stateUpdate.metadata && typeof stateUpdate.metadata === "object" && !Array.isArray(stateUpdate.metadata) ? { metadata: stateUpdate.metadata as JsonObject } : {}),
        sender: { session, message: { kind: "state update", label: "client.state_update", domainId, inputId } }
      })) return;
    }
    this.writeOrder.enqueue(this.owners.keyOf(session), {
      ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
      recordingId: active.recordingId,
      entry: {
        type: "observation",
        observationType: "client.state_update",
        sourceId: `client.${session.clientId}.observations`,
        correlationId: messageId,
        payload: stateUpdate
      },
      sender: { session, message: { kind: "state update", label: "client.state_update", executable: false } }
    });
  }

  private async recordGatewayInput(input: {
    active: { projectId?: string | null; recordingId: string; domainId?: string | null };
    domainId: string;
    inputId: string;
    payload: JsonObject;
    timestampMs?: number;
    sourceId: string;
    messageId: string;
    metadata?: JsonObject;
    sender: ClientMessageSender;
  }): Promise<boolean> {
    if (!this.io?.hasInput(input.domainId, input.inputId)) return false;
    const recorder = new AutomationStudioIoRecorder({
      automationStudio: this.automationStudio,
      io: this.io,
      domainId: input.domainId,
      ...(input.active.projectId !== undefined ? { projectId: input.active.projectId } : {})
    });
    await this.appendOrDiscard(input.active, [input.sender], () => recorder.recordInput(input.active.recordingId, input.inputId, createEnvelope({
      domainId: input.domainId,
      ioId: input.inputId,
      payload: input.payload,
      ...(input.timestampMs !== undefined ? { timestampMs: input.timestampMs } : {}),
      metadata: compactJsonObject({ sourceId: input.sourceId, clientGatewayMessageId: input.messageId, ...(input.metadata ?? {}) })
    })));
    return true;
  }

  private async appendActionResult(session: ClientGatewaySession, command: ClientGatewayActionCommand, answered: ClientGatewayActionResult): Promise<void> {
    const result = withoutEnvironmentSecretValues(answered);
    const active = this.activeRecordings.get(this.owners.keyOf(session));
    if (!active) return;
    await this.writeOrder.flush(this.owners.keyOf(session));
    await this.automationStudio.appendRecordingEvent({
      ...(active.projectId !== undefined ? { projectId: active.projectId } : {}),
      recordingId: active.recordingId,
      entry: {
        type: "action",
        actionType: command.actionType,
        parameters: command.parameters ?? {},
        ...(command.target ? { target: { type: String(command.target.type ?? "client-target"), metadata: command.target } } : {}),
        origin: "runtime",
        startedAt: result.startedAt ?? Date.now(),
        ...(result.completedAt !== undefined ? { completedAt: result.completedAt } : {}),
        sourceId: `client.${session.clientId}.events`,
        correlationId: result.commandId,
        result: {
          status: result.status,
          ...(result.message ?? result.error ? { message: result.message ?? result.error } : {}),
          metadata: compactJsonObject({ ...(result.payload !== undefined ? { payload: result.payload } : {}), ...(result.metadata ?? {}) })
        }
      }
    });
  }

  private session(sessionId: string): ClientGatewaySession {
    const session = this.gateway.snapshot().sessions.find((item) => item.sessionId === sessionId);
    if (!session) throw new Error(`Unknown client gateway session: ${sessionId}`);
    return session;
  }
}

/** A client's `client.start_recording` still being handled; its later messages wait on `settled`. */
type PendingClientStart = { recordingId: string; settled: Promise<void>; stopRequested: boolean };

/** A client message that writes to its recording, and so is stored in the order it arrived. */
type ClientRecordingMessageEvent = Extract<ClientGatewayEvent, { type: "client.recording_entry" | "client.recording_event" | "client.snapshot" | "client.state_update" | "client.error" }>;

function compactJsonObject(value: Record<string, unknown>): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as JsonObject;
}

function stringMetadataValue(metadata: JsonObject | undefined, key: string): string | undefined {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}


