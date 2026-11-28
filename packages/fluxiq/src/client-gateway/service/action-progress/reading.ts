import {
  CLIENT_GATEWAY_ACTION_PROGRESS_KINDS,
  CLIENT_GATEWAY_ACTION_PROGRESS_REASONS,
  type ClientGatewayActionProgress,
  type ClientGatewayActionProgressKind,
  type ClientGatewayActionProgressReason
} from "@fluxiq/contracts/client-gateway";

const KINDS: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTION_PROGRESS_KINDS);
const REASONS: ReadonlySet<unknown> = new Set(CLIENT_GATEWAY_ACTION_PROGRESS_REASONS);
/** The longest wait a client may state, in whole seconds (`ClientGatewayActionProgress.seconds`). */
const MAX_SECONDS = 600;

/**
 * A client's `client.action_progress` payload read into the contract's closed
 * shape (t1099), or `undefined` when it cannot be: the client is untrusted, so
 * nothing it sent is copied as is.
 *
 * The message is dropped (`undefined`) without a non-empty `commandId` or with
 * a `kind` outside the contract's set: there is nothing to say then. A
 * `reason` outside the set, or a `seconds` that is not a finite number within
 * 0..600 once rounded, drops only that field, so a newer client's wait is
 * still told by its kind's own words. Any other field is left out.
 */
export function readClientGatewayActionProgress(payload: unknown): ClientGatewayActionProgress | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  const { commandId, kind, reason, seconds } = payload as Record<string, unknown>;
  if (typeof commandId !== "string" || commandId.trim() === "" || !KINDS.has(kind)) return undefined;
  const wait = readSeconds(seconds);
  return {
    commandId,
    kind: kind as ClientGatewayActionProgressKind,
    ...(REASONS.has(reason) ? { reason: reason as ClientGatewayActionProgressReason } : {}),
    ...(wait === undefined ? {} : { seconds: wait })
  };
}

/** Whole seconds within 0..600, or `undefined`. `+ 0` turns a rounded `-0` into `0`. */
function readSeconds(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const whole = Math.round(value) + 0;
  return whole >= 0 && whole <= MAX_SECONDS ? whole : undefined;
}
