import { readClientGatewayTraceOperation, type ClientGatewayTraceEvent, type ClientGatewayTraceOperation } from "../../../../client-gateway/index.ts";

/**
 * The action commands a stored trace sent, in its order, read as the matcher reads them: what a
 * kept recording names as its operations. A command that cannot be read names none.
 */
export function automationStudioFlowRecordingTraceOperations(events: readonly ClientGatewayTraceEvent[]): readonly ClientGatewayTraceOperation[] {
  const operations: ClientGatewayTraceOperation[] = [];
  for (const event of events) {
    if (event.kind !== "outbound" || event.messageType !== "server.execute_action" || event.payload.encoding !== "json") continue;
    const message = event.payload.value;
    const payload = typeof message === "object" && message !== null && !Array.isArray(message) ? (message as { readonly payload?: unknown }).payload : undefined;
    const operation = readClientGatewayTraceOperation(payload);
    if (operation.actionType !== "") operations.push(operation);
  }
  return Object.freeze(operations);
}
