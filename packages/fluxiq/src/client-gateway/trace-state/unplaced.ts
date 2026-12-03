/**
 * The command metadata by which a domain says a step found none of its targets in the view the
 * recording shows, so nothing was sent for it: `{ fields: ["parameters.target"] }`, the paths of
 * the targets it looked for, never their values. The state engine answers it as failed and keeps
 * it as the run's gap while nothing is sent after it.
 */
export const CLIENT_GATEWAY_TRACE_STATE_UNPLACED = "traceStateUnplaced";

/** The fields an unplaced command looked for, or `undefined` for any other command. */
export function clientGatewayTraceStateUnplacedFields(payload: { readonly [key: string]: unknown }): readonly string[] | undefined {
  const metadata = payload.metadata;
  const said = isRecord(metadata) ? metadata[CLIENT_GATEWAY_TRACE_STATE_UNPLACED] : undefined;
  if (!isRecord(said)) return undefined;
  return Array.isArray(said.fields) ? said.fields.filter((field): field is string => typeof field === "string") : [];
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
