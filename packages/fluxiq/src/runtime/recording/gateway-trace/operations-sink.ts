// The sink that keeps a list of the action commands an episode's trace took, as the trace took
// them: it sits behind the screening sink, so each operation is read from the screened payload
// that is stored. A Flow recording names its operations from this list synchronously, while its
// trace is still being written (`./attempt-recording/`); the trace itself stays the record.
// Everything else passes through unchanged.

import {
  readClientGatewayTraceOperation,
  type ClientGatewayTraceArtifactInput,
  type ClientGatewayTraceCheckpointInput,
  type ClientGatewayTraceCheckpointResult,
  type ClientGatewayTraceCloseInput,
  type ClientGatewayTraceEventInput,
  type ClientGatewayTraceManifest,
  type ClientGatewayTraceOperation,
  type ClientGatewayTraceRecordResult,
  type ClientGatewayTraceSink,
  type ClientGatewayTraceSinkStatus
} from "../../../client-gateway/index.ts";

const ACTION_COMMAND = "server.execute_action";

export class AutomationStudioGatewayTraceOperationsSink implements ClientGatewayTraceSink {
  private readonly inner: ClientGatewayTraceSink;
  private readonly taken: ClientGatewayTraceOperation[] = [];

  constructor(inner: ClientGatewayTraceSink) {
    this.inner = inner;
  }

  /** Every action command the trace recorded, in the order it recorded them. */
  operations(): readonly ClientGatewayTraceOperation[] {
    return Object.freeze([...this.taken]);
  }

  record(input: ClientGatewayTraceEventInput): ClientGatewayTraceRecordResult {
    const result = this.inner.record(input);
    if (result.status === "recorded" && input.kind === "outbound" && input.messageType === ACTION_COMMAND) {
      const operation = operationOf(input);
      if (operation !== undefined) this.taken.push(operation);
    }
    return result;
  }

  recordArtifact(input: ClientGatewayTraceArtifactInput): ClientGatewayTraceRecordResult {
    return this.inner.recordArtifact(input);
  }

  markCheckpoint(input: ClientGatewayTraceCheckpointInput): ClientGatewayTraceCheckpointResult {
    return this.inner.markCheckpoint(input);
  }

  flush(): Promise<void> {
    return this.inner.flush();
  }

  close(input: ClientGatewayTraceCloseInput): Promise<ClientGatewayTraceManifest> {
    return this.inner.close(input);
  }

  status(): ClientGatewayTraceSinkStatus {
    return this.inner.status();
  }
}

/**
 * The command's operation, read as the state engine reads a recorded one
 * (`client-gateway/trace-state/recorded-calls.ts`: JSON payloads only); nothing for a payload
 * that is not a readable command.
 */
function operationOf(input: ClientGatewayTraceEventInput): ClientGatewayTraceOperation | undefined {
  const message = input.payload.encoding === "json" ? input.payload.value : undefined;
  const payload = isRecord(message) ? message.payload : undefined;
  const operation = readClientGatewayTraceOperation(payload);
  return operation.actionType === "" ? undefined : operation;
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
