import { AsyncLocalStorage } from "node:async_hooks";
import { parseRuntimeFailureRecord } from "@fluxiq/contracts/runtime";
import { readRuntimeTargetActionability } from "./result-control/index.ts";
import { AutomationStudioActivityCommandProgress } from "./automation-activity/progress/index.ts";
import { ClientGatewayCommandContext, ClientGatewayCommandOutcome } from "../client-gateway/service/command-ledger/index.ts";
import type {
  ClientGatewayActionCommand,
  ClientGatewayActionResult,
  ClientGatewayCapability,
  ClientGatewayEvent,
  ClientGatewayService,
  ClientGatewaySession
} from "../client-gateway/index.ts";
import type { JsonObject } from "../core/index.ts";
import type {
  FluxIQRuntimeCapability,
  FluxIQRuntimeClient,
  FluxIQRuntimeCommand,
  FluxIQRuntimeCommandResult,
  FluxIQRuntimeDispatchContext,
  FluxIQRuntimeEvent,
  FluxIQRuntimeEventHandler,
  FluxIQRuntimeTransport
} from "./contracts.ts";

export type ClientGatewayRuntimeTransportOptions = {
  gateway: ClientGatewayService;
  transportId?: string;
  label?: string;
};

/**
 * Which connected clients the work in progress may act in (t1114, tenant isolation): a person's FluxNode run
 * acts only in sessions that person paired (`operatorUserId`), and in exactly the one it names (`sessionId`)
 * when it names one. Set around the work by its caller (`ClientGatewayRuntimeTransport.actingFor`) and read
 * at every dispatch, so nothing the work reaches can pick another person's browser. Absent, any session.
 */
export type ClientGatewayActingClient = { sessionId?: string | undefined; operatorUserId?: string | undefined };

const ACTING = new AsyncLocalStorage<ClientGatewayActingClient>();

export class ClientGatewayRuntimeTransport implements FluxIQRuntimeTransport {
  /** Runs `work` acting only in the sessions `acting` allows; an inner frame replaces an outer one for its own work. */
  static actingFor<T>(acting: ClientGatewayActingClient, work: () => Promise<T>): Promise<T> {
    return ACTING.run(acting, work);
  }

  /** Which sessions the work in progress may act in, when a caller said so (`actingFor`). */
  static acting(): ClientGatewayActingClient | undefined {
    return ACTING.getStore();
  }

  readonly transportId: string;
  readonly label: string;
  readonly kind = "websocket" as const;
  private readonly gateway: ClientGatewayService;
  private readonly handlers = new Set<FluxIQRuntimeEventHandler>();
  /** Which unit of work each command in flight was sent from, so its client's progress is said there (t1099). */
  private readonly progress = new AutomationStudioActivityCommandProgress();

  constructor(options: ClientGatewayRuntimeTransportOptions) {
    this.gateway = options.gateway;
    this.transportId = options.transportId ?? "client-gateway";
    this.label = options.label ?? "Client Gateway";
    this.gateway.onEvent((event) => {
      void this.forwardGatewayEvent(event).catch((error: unknown) => {
        // A subscriber's failure is said on the gateway's audit, its kind only: the gateway goes on, and no other event waits for it.
        this.gateway.recordTransportEvent("runtime.event_not_forwarded", "A gateway event could not be handed on to the runtime.", { sessionId: event.session.sessionId, eventType: event.type, error: error instanceof Error ? error.name : typeof error });
      });
    });
    this.gateway.actionProgress.subscribe((progress) => {
      this.progress.receive(progress);
    });
  }

  clients(): FluxIQRuntimeClient[] {
    return this.gateway.snapshot().sessions.map((session) => runtimeClientFromGatewaySession(session));
  }

  async dispatch(command: FluxIQRuntimeCommand, context: FluxIQRuntimeDispatchContext = {}): Promise<FluxIQRuntimeCommandResult> {
    const required = Object.hasOwn(context, "commandContext");
    if (required) {
      ClientGatewayCommandContext.owner(context.commandContext!);
      if (!ClientGatewayCommandOutcome.observer(context.commandContext!)) throw new Error("runtime.required_context_missing");
      if (command.kind !== "execute_action") { await ClientGatewayCommandOutcome.stop(context.commandContext!, "unsupported_command"); throw new Error("runtime.unsupported_required_command"); }
    }
    const session = this.selectSession(command, context);
    if (!session) {
      if (required) await ClientGatewayCommandOutcome.stop(context.commandContext!, "missing_session");
      return rejected(command, "No paired client gateway session matches the requested runtime command.");
    }
    if (command.kind === "execute_action") {
      // Every action command says whether its act can last; one that does not is refused here, unsent.
      if (typeof command.lasting !== "boolean") {
        if (required) await ClientGatewayCommandOutcome.stop(context.commandContext!, "lasting_missing");
        return rejected(command, "The command did not say whether its action can make a lasting change, so it was not sent.");
      }
      const action = actionCommandFromRuntime(command, command.lasting);
      if (Object.hasOwn(context, "commandContext")) {
        ClientGatewayCommandContext.owner(context.commandContext!);
        const durable = this.gateway.executeAction(session.sessionId, action, { context: context.commandContext!, ...(context.signal ? { signal: context.signal } : {}) });
        const outcome = await this.awaitTracked(durable.commandId, durable.result);
        if (outcome.status === "refused_unsent") return {
          commandId: command.commandId ?? "unknown",
          status: context.signal?.aborted ? "cancelled" : "failed",
          message: "The command was not sent. Its host can be acquired again for another attempt.",
          ...(context.signal?.aborted ? {} : { failure: { category: "action_failed" as const, code: "executor.required_command_not_sent", retryable: true, stage: "dispatch" as const, effect: "unacted" as const } })
        };
        if (outcome.status !== "completed") { await ClientGatewayCommandOutcome.stop(context.commandContext!, outcome.status); return { commandId: command.commandId ?? "unknown", status: "unknown", error: `Required command ${outcome.status}.` }; }
        return hostResultFromGateway(outcome.result);
      }
      const response = this.gateway.executeAction(session.sessionId, action);
      // The client is untrusted: its failure record survives only when it parses.
      const { failure: reported, clearedWait: reportedWait, ...result }: ClientGatewayActionResult = await this.awaitTracked(response.commandId, response.result);
      const clearedWait = readableClearedWait(reportedWait);
      const failure = parseRuntimeFailureRecord(reported);
      return hostResultFromGateway({ ...result, ...(failure ? { failure } : {}), ...(clearedWait ? { clearedWait } : {}) });
    }
    if (command.kind === "capture_snapshot") {
      await this.gateway.captureSnapshot(session.sessionId, {
        ...(command.metadata?.kind && typeof command.metadata.kind === "string" ? { kind: command.metadata.kind } : {}),
        ...(command.metadata ? { metadata: command.metadata } : {})
      });
      return {
        commandId: command.commandId ?? `gateway.snapshot.${Date.now()}`,
        status: "succeeded",
        message: "Snapshot command dispatched to client gateway session."
      };
    }
    return rejected(command, `Client gateway transport cannot dispatch runtime command kind: ${command.kind}.`);
  }
  async dispatchWithCommandContext(command: FluxIQRuntimeCommand, context: FluxIQRuntimeDispatchContext): Promise<FluxIQRuntimeCommandResult> {
    if (!Object.hasOwn(context, "commandContext")) throw new Error("runtime.required_context_missing");
    return await this.dispatch(command, context);
  }

  /**
   * Waits for a command's `result` while its client's progress on it is said
   * on the unit of work that sent it (t1099); forgotten once it settles --
   * answered, timed out, cancelled or refused -- so a late progress says nothing.
   */
  private async awaitTracked<T>(commandId: string, result: Promise<T>): Promise<T> {
    const forget = this.progress.track(commandId);
    try {
      return await result;
    } finally {
      forget();
    }
  }

  onEvent(handler: FluxIQRuntimeEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /**
   * A browser that reconnects keeps its clientId, so one client can have
   * several sessions. Only a paired session whose socket is still open can
   * answer a command, and of those the newest is the browser as it is now.
   */
  private selectSession(command: FluxIQRuntimeCommand, context: FluxIQRuntimeDispatchContext): ClientGatewaySession | undefined {
    // Reversed first so that, the sort being stable, a tie goes to the later session.
    const acting = ACTING.getStore();
    const ready = this.gateway.snapshot().sessions
      .filter((session) => session.status === "ready" && session.disconnectedAt === undefined)
      // Fails closed: with no session the work may act in, the command is refused, never sent elsewhere.
      .filter((session) => acting === undefined || ((acting.sessionId === undefined || session.sessionId === acting.sessionId) && (acting.operatorUserId === undefined || session.operatorUserId === acting.operatorUserId)))
      .reverse()
      .sort((left, right) => right.connectedAt - left.connectedAt);
    const preferred = context.preferredSessionId
      ? ready.find((session) => session.sessionId === context.preferredSessionId)
      : context.preferredClientId
        ? ready.find((session) => session.clientId === context.preferredClientId)
        : undefined;
    if (preferred && sessionMatchesCommand(preferred, command)) return preferred;
    return ready.find((session) => sessionMatchesCommand(session, command));
  }

  private async forwardGatewayEvent(event: ClientGatewayEvent): Promise<void> {
    const client = runtimeClientFromGatewaySession(event.session);
    if (event.type === "session.ready") await this.emit({ type: "client.ready", client });
    else if (event.type === "session.disconnected") await this.emit({ type: "client.disconnected", client });
    else if (event.type === "client.state_update") await this.emit({ type: "state.update", client, payload: event.message.payload as unknown as JsonObject });
    else if (event.type === "client.snapshot") await this.emit({ type: "snapshot", client, payload: event.message.payload as unknown as JsonObject });
    else if (event.type === "client.recording_event") await this.emit({ type: "recording.event", client, payload: event.message.payload as unknown as JsonObject });
    // Compatibility action results remain gateway diagnostics. Only the awaited
    // dispatch result can become RuntimeService's authoritative completion.
    else if (event.type === "client.error") {
      await this.emit({
        type: "runtime.error",
        message: event.message.payload.message,
        metadata: {
          clientId: event.session.clientId,
          ...(event.message.payload.code ? { code: event.message.payload.code } : {}),
          ...(event.message.payload.metadata ?? {})
        }
      });
    }
  }

  private async emit(event: FluxIQRuntimeEvent): Promise<void> {
    await Promise.all([...this.handlers].map((handler) => handler(event)));
  }
}

export function runtimeClientFromGatewaySession(session: ClientGatewaySession): FluxIQRuntimeClient {
  const client: FluxIQRuntimeClient = {
    clientId: session.clientId,
    sessionId: session.sessionId,
    label: session.name,
    transport: "websocket",
    status: runtimeStatusFromGatewaySession(session.status),
    capabilities: session.capabilities.map(runtimeCapabilityFromGatewayCapability),
    connectedAt: session.connectedAt,
    lastSeenAt: session.lastSeenAt
  };
  const domainId = domainIdFromMetadata(session.metadata);
  if (domainId !== undefined) client.domainId = domainId;
  if (session.metadata !== undefined) client.metadata = session.metadata;
  return client;
}

function runtimeCapabilityFromGatewayCapability(capability: ClientGatewayCapability): FluxIQRuntimeCapability {
  const runtimeCapability: FluxIQRuntimeCapability = {
    id: capability.id,
    kind: capability.kind,
  };
  if (capability.label !== undefined) runtimeCapability.label = capability.label;
  if (capability.actionTypes !== undefined) runtimeCapability.actionTypes = capability.actionTypes;
  if (capability.metadata !== undefined) {
    runtimeCapability.metadata = capability.metadata;
    const domainId = domainIdFromMetadata(capability.metadata);
    if (domainId !== undefined) runtimeCapability.domainId = domainId;
  }
  return runtimeCapability;
}

function runtimeStatusFromGatewaySession(status: ClientGatewaySession["status"]): FluxIQRuntimeClient["status"] {
  if (status === "ready") return "ready";
  if (status === "pairing_required") return "pairing_required";
  if (status === "disconnected") return "offline";
  return "available";
}

function actionCommandFromRuntime(command: FluxIQRuntimeCommand, lasting: boolean): ClientGatewayActionCommand {
  return {
    actionType: command.actionType ?? command.outputId ?? command.capabilityId ?? command.kind,
    lasting,
    ...(command.parameters ? { parameters: command.parameters } : {}),
    ...(command.target ? { target: command.target } : {}),
    ...(command.timeoutMs !== undefined ? { timeoutMs: command.timeoutMs } : {}),
    ...(command.metadata ? { metadata: command.metadata } : {}),
    ...(command.humanness !== undefined ? { humanness: command.humanness } : {}),
    ...(command.humannessMisclick === true ? { humannessMisclick: true as const } : {})
  };
}

function sessionMatchesCommand(session: ClientGatewaySession, command: FluxIQRuntimeCommand): boolean {
  // A session serves a domain when it says so itself or one of its capabilities
  // does, as `RuntimeService` matches the client it projects to.
  if (command.domainId !== undefined && domainIdFromMetadata(session.metadata) !== command.domainId
    && !session.capabilities.some((capability) => domainIdFromMetadata(capability.metadata) === command.domainId)) return false;
  if (command.capabilityId && !session.capabilities.some((capability) => capability.id === command.capabilityId)) return false;
  if (command.actionType && !session.capabilities.some((capability) => capability.actionTypes?.includes(command.actionType!))) return false;
  return true;
}

function domainIdFromMetadata(metadata: JsonObject | undefined): string | null | undefined {
  const domainId = metadata?.domainId;
  return typeof domainId === "string" || domainId === null ? domainId : undefined;
}

function rejected(command: FluxIQRuntimeCommand, message: string): FluxIQRuntimeCommandResult {
  return {
    commandId: command.commandId ?? `rejected.${Date.now()}`,
    status: "rejected",
    message,
    error: message
  };
}

/** Client fields are untrusted; only whole, nonnegative elapsed milliseconds survive. */
function readableClearedWait(value: unknown): { waitedMs: number } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const waitedMs = (value as { waitedMs?: unknown }).waitedMs;
  return typeof waitedMs === "number" && Number.isSafeInteger(waitedMs) && waitedMs >= 0 ? { waitedMs } : undefined;
}

/** Lift only after acceptance; the raw gateway result remains the receipt's input. */
function hostResultFromGateway(result: ClientGatewayActionResult): FluxIQRuntimeCommandResult {
  const reading = readRuntimeTargetActionability(Object.getOwnPropertyDescriptor(result, "payload")?.value);
  return { ...result, ...(reading.kind === "valid" ? { actionability: reading.record } : {}) };
}
