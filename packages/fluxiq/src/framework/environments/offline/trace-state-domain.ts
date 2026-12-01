import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayTraceOperation, ClientGatewayTraceRecordedPayload, ClientGatewayTraceStateAnswerReading, ClientGatewayTraceStateDomain } from "../../../client-gateway/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentActionReply, environmentViewDigest } from "../views/index.ts";

const UNREAD: ClientGatewayTraceStateAnswerReading = Object.freeze({ outcome: "failed", position: null, rows: null, timedOut: false });

/**
 * An environment's half of the state engine (`client-gateway/trace-state/`), made from what the
 * environment declares, so the offline engine can run a Flow on its recordings:
 *
 * - **Kind.** An action that `returns: "data"` reads; every other action acts, since it may change
 *   the view. An environment has no page moves: a view has no address to go to.
 * - **Same call.** Two commands are the same call when their action, the client's refs for every
 *   target and every other value are equal (`ClientGatewayTraceOperation.key`). A Flow run on a
 *   recording finds its targets in the views that recording holds, by the same identity rules as a
 *   live run, so the same target has the same ref there. Nothing is normalised away.
 * - **Position.** Where an answer says the client is: a digest of the view it carries, secret
 *   values left out; nothing for an answer without a view.
 * - **Rows.** A read's data, each row by its canonical JSON (one row when the data is not a list).
 * - What the recording cannot answer for a read is told as a read that found nothing.
 */
export function environmentTraceStateDomain(environment: Environment, names: EnvironmentNames): ClientGatewayTraceStateDomain {
  const reads = (operation: ClientGatewayTraceOperation): boolean => {
    const name = names.actionOf(operation.actionType);
    return name !== undefined && environment.actions[name]?.returns === "data";
  };
  const domain: ClientGatewayTraceStateDomain = {
    normalisations: Object.freeze([]),
    labelCall: (operation) => (reads(operation) ? "read" : "act"),
    pageMoveForm: () => "absolute",
    canonicalKey: (operation) => operation.key,
    siblingKey: (operation) => operation.key,
    waitMs: () => null,
    readAnswer: (answer) => (answer === null ? UNREAD : readingOf(environment, answer)),
    isOneTimeLayerAct: () => false,
    handleScope: () => (operation) => operation,
    unansweredCall: (operation) => (reads(operation) ? { status: "succeeded", payload: {} } : null),
    computeRead: () => null,
    recordedAnswerFits: () => true
  };
  return Object.freeze(domain);
}

/** A recorded `client.action_result` payload as the environment's own `result` reads it. */
function readingOf(environment: Environment, answer: ClientGatewayTraceRecordedPayload): ClientGatewayTraceStateAnswerReading {
  const status = answer.status;
  const result = environment.result(environmentActionReply(answer as unknown as ClientGatewayActionResult));
  return {
    outcome: result.status === "succeeded" ? "succeeded" : "failed",
    position: result.view === undefined ? null : environmentViewDigest(result.view),
    rows: result.data === undefined || result.data === null ? null : (Array.isArray(result.data) ? result.data : [result.data]).map(canonicalText),
    timedOut: status === "timed_out"
  };
}

function canonicalText(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== "object" || value === null) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) sorted[key] = canonical((value as Record<string, unknown>)[key]);
  return sorted;
}
