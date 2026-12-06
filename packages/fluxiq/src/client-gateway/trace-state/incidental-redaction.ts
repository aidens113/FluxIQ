import { jsonText } from "@fluxiq/contracts/json";
import type { ClientGatewayTraceEvent } from "../trace/index.ts";

// Only string-level screening hits inside the passive view snapshot or envelope metadata
// can be recovered when the structured JSON payload remains intact; command arguments,
// extracted outputs, action status/failures, and full-message redactions stay rejected.
const INCIDENTAL_INBOUND_PATH = /^\/payload\/(?:snapshot|metadata)(?:\/|$)/u;

/**
 * Re-serializes a structured inbound JSON event whose capture redactions landed solely inside
 * passive `payload.snapshot` or `payload.metadata` paths, returning `undefined` whenever the
 * event was withheld globally, is not structured JSON, or redacted any substantive field.
 */
export function clientGatewayTraceStateReadableInboundEvent(event: ClientGatewayTraceEvent): { readonly text: string } | undefined {
  if (event.kind !== "inbound" || event.redactions.length === 0) return undefined;
  if (event.payload.encoding !== "json") return undefined;
  if (!isRecord(event.payload.value) || !isRecord(event.payload.value.payload)) return undefined;
  if (!event.redactions.every((redaction) => INCIDENTAL_INBOUND_PATH.test(redaction.path))) return undefined;
  return { text: jsonText(event.payload.value) };
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
