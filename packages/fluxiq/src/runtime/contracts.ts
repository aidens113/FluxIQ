import type { RuntimeFailureRecord, RuntimeTargetActionabilityRecord } from "@fluxiq/contracts/runtime";
import type { JsonObject } from "../core/index.ts";

export type FluxIQRuntimeTransportKind =
  | "direct"
  | "websocket"
  | "native"
  | "worker"
  | "remote"
  | "custom";

export type FluxIQRuntimeCapabilityKind =
  | "recording"
  | "snapshot"
  | "action"
  | "state"
  | "flow"
  | "native-node"
  | "runtime"
  | "custom";

export type FluxIQRuntimeCapability = {
  id: string;
  label?: string;
  kind: FluxIQRuntimeCapabilityKind;
  domainId?: string | null;
  actionTypes?: string[];
  inputIds?: string[];
  outputIds?: string[];
  metadata?: JsonObject;
};

export type FluxIQRuntimeClientStatus =
  | "available"
  | "pairing_required"
  | "ready"
  | "busy"
  | "offline";

export type FluxIQRuntimeClient = {
  clientId: string;
  sessionId?: string;
  label: string;
  transport: FluxIQRuntimeTransportKind;
  status: FluxIQRuntimeClientStatus;
  domainId?: string | null;
  capabilities: FluxIQRuntimeCapability[];
  connectedAt?: number;
  lastSeenAt?: number;
  metadata?: JsonObject;
};

export type FluxIQRuntimeCommandKind =
  | "execute_action"
  | "capture_snapshot"
  | "read_state"
  | "run_flow"
  | "custom";

export type FluxIQRuntimeCommand = {
  commandId?: string;
  kind: FluxIQRuntimeCommandKind;
  domainId?: string | null;
  capabilityId?: string;
  actionType?: string;
  inputId?: string;
  outputId?: string;
  parameters?: JsonObject;
  target?: JsonObject;
  timeoutMs?: number;
  metadata?: JsonObject;
  /** How human the run's input looks, 0 to 100; present only when the run's options set it. */
  humanness?: number;
  /** Set only above humanness 0 on a step Core knows is not lasting (`ClientGatewayActionCommand.humannessMisclick`); absent otherwise. */
  humannessMisclick?: true;
  /**
   * Whether the action can make a change that lasts (`ClientGatewayActionCommand.lasting`):
   * false only on a step Core knows is not lasting. An `execute_action` sent to a client
   * gateway must say it, and is refused unsent when it does not.
   */
  lasting?: boolean;
};

export type FluxIQRuntimeCommandStatus =
  | "succeeded"
  | "failed"
  | "timed_out"
  | "cancelled"
  | "rejected"
  | "unknown";

export type FluxIQRuntimeCommandResult = {
  commandId: string;
  status: FluxIQRuntimeCommandStatus;
  startedAt?: number;
  completedAt?: number;
  message?: string;
  payload?: JsonObject;
  target?: JsonObject;
  error?: string;
  /** Structured failure from the adapter or client. Values from a client are validated by the transport. */
  failure?: RuntimeFailureRecord;
  /** Validated exact-target measurement; absence is unknown, with no effect or retry claim. */
  actionability?: RuntimeTargetActionabilityRecord;
  /**
   * A wait on the target that cleared by itself while the command ran -- a check
   * the page stood up and then took down, with nobody asked -- and how long it
   * stood, in whole milliseconds. Absent when there was no such wait. The
   * adapter lifts it here from its own result shape; Automation Studio tells a
   * Flow run's person about it and reads nothing else off the payload for it.
   */
  clearedWait?: { waitedMs: number };
  metadata?: JsonObject;
};

export type FluxIQRuntimeRunStatus =
  | "queued"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "cancelled";

export type FluxIQRuntimeRun = {
  schemaVersion: "0.1";
  runId: string;
  projectId?: string | null;
  domainId?: string | null;
  targetKind: "flow" | "node" | "command" | "recording" | "custom";
  targetId: string;
  status: FluxIQRuntimeRunStatus;
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  selectedClientId?: string;
  selectedSessionId?: string;
  transport?: FluxIQRuntimeTransportKind;
  commandIds: string[];
  traceRef?: string;
  metadata?: JsonObject;
};

export type FluxIQRuntimeCommandAttempt = {
  attemptId: string;
  commandId: string;
  runId?: string;
  command: FluxIQRuntimeCommand & { commandId: string };
  status: "dispatched" | FluxIQRuntimeCommandStatus;
  transport?: FluxIQRuntimeTransportKind;
  adapterId?: string;
  clientId?: string;
  sessionId?: string;
  dispatchedAt: number;
  settledAt?: number;
  result?: FluxIQRuntimeCommandAttemptResult;
  message?: string;
};

export type FluxIQRuntimeExecutionContext = {
  /** Fixed epoch milliseconds for relative task dates within this execution. */
  referenceNow?: number;
  runId?: string;
  signal?: AbortSignal;
  now?: () => number;
  /** Authentic server collaborator; never command JSON/metadata or saved attempts. */
  commandContext?: import("../client-gateway/service/command-ledger/index.ts").ClientGatewayCommandContext;
};

/**
 * What a withheld value reads as in a command attempt the runtime keeps. A
 * constant rather than a removed field, so a reader can tell a value that was
 * withheld from one that was never there.
 */
export const FLUXIQ_RUNTIME_WITHHELD_VALUE = "[withheld]";

/**
 * The result a command attempt keeps: the command's result, except that a
 * payload its caller withheld reads as `FLUXIQ_RUNTIME_WITHHELD_VALUE`.
 */
export type FluxIQRuntimeCommandAttemptResult = Omit<FluxIQRuntimeCommandResult, "payload"> & {
  payload?: JsonObject | typeof FLUXIQ_RUNTIME_WITHHELD_VALUE;
};

/**
 * Values a command carries that its caller supplied from run-time data of
 * unknown sensitivity. The runtime is told that they are withheld, never why.
 */
export type FluxIQRuntimeWithheldValues = {
  /** Each is replaced wherever it appears inside a string. */
  texts: string[];
  /** Each is replaced where a number equals it. */
  numbers: number[];
};

export type FluxIQRuntimeDispatchContext = FluxIQRuntimeExecutionContext & {
  preferredClientId?: string;
  preferredSessionId?: string;
  /**
   * Withheld from the command attempt the runtime keeps and saves: from the
   * command's `parameters`, `target` and `metadata`, and from the result's
   * `message`, `error`, `payload`, `target`, `metadata` and the `expected` and
   * `actual` prose of its `failure`, each replaced in place. The adapter or
   * transport still executes the command as given, and is never handed this
   * list.
   */
  withheldValues?: FluxIQRuntimeWithheldValues;
  /**
   * The attempt the runtime keeps and saves holds `FLUXIQ_RUNTIME_WITHHELD_VALUE`
   * in place of `result.payload`; the caller still receives it. A result with no
   * payload gains none. Like `withheldValues`, never handed to the adapter or
   * transport.
   */
  withheldResultPayload?: boolean;
};

export type FluxIQRuntimeAdapter = {
  adapterId: string;
  label: string;
  transport: Exclude<FluxIQRuntimeTransportKind, "websocket" | "remote">;
  domainId?: string | null;
  capabilities(): Promise<FluxIQRuntimeCapability[]> | FluxIQRuntimeCapability[];
  canExecute?(command: FluxIQRuntimeCommand): Promise<boolean> | boolean;
  executeWithCommandContext?(command: FluxIQRuntimeCommand, context: FluxIQRuntimeExecutionContext): Promise<FluxIQRuntimeCommandResult> | FluxIQRuntimeCommandResult;
  execute(
    command: FluxIQRuntimeCommand,
    context: FluxIQRuntimeExecutionContext
  ): Promise<FluxIQRuntimeCommandResult> | FluxIQRuntimeCommandResult;
  captureSnapshot?(
    command: FluxIQRuntimeCommand,
    context: FluxIQRuntimeExecutionContext
  ): Promise<FluxIQRuntimeCommandResult> | FluxIQRuntimeCommandResult;
  readState?(
    command: FluxIQRuntimeCommand,
    context: FluxIQRuntimeExecutionContext
  ): Promise<FluxIQRuntimeCommandResult> | FluxIQRuntimeCommandResult;
};

export type FluxIQRuntimeTransport = {
  transportId: string;
  label: string;
  kind: Exclude<FluxIQRuntimeTransportKind, "direct" | "native">;
  clients(): FluxIQRuntimeClient[];
  dispatchWithCommandContext?(command: FluxIQRuntimeCommand, context: FluxIQRuntimeDispatchContext): Promise<FluxIQRuntimeCommandResult>;
  dispatch(
    command: FluxIQRuntimeCommand,
    context: FluxIQRuntimeDispatchContext
  ): Promise<FluxIQRuntimeCommandResult>;
  onEvent(handler: FluxIQRuntimeEventHandler): () => void;
};

export type FluxIQRuntimeEvent =
  | { type: "client.connected"; client: FluxIQRuntimeClient }
  | { type: "client.ready"; client: FluxIQRuntimeClient }
  | { type: "client.disconnected"; client: FluxIQRuntimeClient }
  | { type: "run.queued"; run: FluxIQRuntimeRun }
  | { type: "run.started"; run: FluxIQRuntimeRun }
  | { type: "run.finished"; run: FluxIQRuntimeRun }
  | { type: "command.dispatched"; runId?: string; command: FluxIQRuntimeCommand }
  | { type: "command.result"; runId?: string; result: FluxIQRuntimeCommandResult }
  | { type: "state.update"; client: FluxIQRuntimeClient; payload: JsonObject }
  | { type: "snapshot"; client: FluxIQRuntimeClient; payload: JsonObject }
  | { type: "recording.event"; client: FluxIQRuntimeClient; payload: JsonObject }
  | { type: "runtime.error"; message: string; metadata?: JsonObject };

export type FluxIQRuntimeEventHandler = (
  event: FluxIQRuntimeEvent,
) => void | Promise<void>;

export type FluxIQRuntimeSnapshot = {
  runtimeId: string;
  clients: FluxIQRuntimeClient[];
  adapters: Array<{
    adapterId: string;
    label: string;
    transport: FluxIQRuntimeAdapter["transport"];
    domainId?: string | null;
    capabilities: FluxIQRuntimeCapability[];
  }>;
  transports: Array<{
    transportId: string;
    label: string;
    kind: FluxIQRuntimeTransport["kind"];
    clients: FluxIQRuntimeClient[];
  }>;
  capabilities: FluxIQRuntimeCapability[];
  runs: FluxIQRuntimeRun[];
  commandAttempts: FluxIQRuntimeCommandAttempt[];
};
