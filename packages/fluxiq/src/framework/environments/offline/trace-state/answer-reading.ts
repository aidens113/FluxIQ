import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { EnvironmentActionResult, EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { clientGatewayActionResultIsLost, type ClientGatewayTraceRecordedPayload, type ClientGatewayTraceStateAnswerReading } from "../../../../client-gateway/index.ts";
import { environmentActionReply, environmentViewDigest } from "../../views/index.ts";
import { environmentCanonicalText } from "./canonical.ts";
import type { EnvironmentWithTrace } from "./environment.ts";
import type { EnvironmentSentCall } from "./sent-call.ts";
import type { EnvironmentSight } from "./sight.ts";

/** The call an answer is to, with what the client showed when it was sent and by the next one. */
export type EnvironmentAnsweredCall = { sent: EnvironmentSentCall; acts: boolean; before: EnvironmentSight | null; after: EnvironmentSight | null };

const UNREAD: ClientGatewayTraceStateAnswerReading = Object.freeze({ outcome: "failed", position: null, rows: null, timedOut: false, lost: false });

/**
 * A recorded `client.action_result` payload as the environment's own `result` reads it: how it
 * came out, where its view stands, and a read's data as rows (each row by its canonical JSON): a
 * typed result's own rows, a list's items, and one row for anything else.
 *
 * **An act that changed nothing is a no-op, never one that landed.** It did where the environment
 * says so (`trace.changedNothing`), and where the view says so: the view the answer carries, and
 * the one the client showed by the next command, are exactly the one the act was sent on. That is
 * proof only where nothing could have changed unseen. So an act that may last, one that answered
 * data, one whose targets are not known, and one on a view that had not settled, or that holds a
 * secret value (which no view shows), is read as having landed.
 */
export function environmentAnswerReading(environment: EnvironmentWithTrace, answer: ClientGatewayTraceRecordedPayload | null, call: EnvironmentAnsweredCall | undefined): ClientGatewayTraceStateAnswerReading {
  if (answer === null) return UNREAD;
  const lost = clientGatewayActionResultIsLost(answer);
  const reply = environmentActionReply(answer as unknown as ClientGatewayActionResult);
  const result = environment.result(reply);
  const nothing = call?.acts === true && (environment.trace?.changedNothing?.(reply) === true || showsNoChange(result, call));
  return {
    outcome: lost || result.status !== "succeeded" ? "failed" : nothing ? "no_effect" : "succeeded",
    position: result.view === undefined ? null : environment.trace?.place?.(result.view) ?? environmentViewDigest(result.view),
    rows: rowsOf(result.data)?.map(environmentCanonicalText) ?? null,
    timedOut: answer.status === "timed_out",
    lost
  };
}

/** A typed result says its rows; with none of them in it (they were streamed), the recording holds none to compare. */
function rowsOf(data: EnvironmentActionResult["data"]): readonly unknown[] | null {
  if (data === undefined || data === null) return null;
  if (Array.isArray(data)) return data;
  if (typeof data !== "object" || !Array.isArray(data.columns)) return [data];
  if (Array.isArray(data.rows)) return data.rows;
  return Object.hasOwn(data, "recordsCapture") ? null : [data];
}

function showsNoChange(result: EnvironmentActionResult, { sent, before, after }: EnvironmentAnsweredCall): boolean {
  if (before === null || after === null || result.view === undefined || result.data !== undefined || sent.mayLast) return false;
  if (!before.view.settled || before.nodes.some(namesSecret)) return false;
  return before.digest === after.digest && before.digest === environmentViewDigest(result.view);
}

function namesSecret(node: EnvironmentNode): boolean {
  return (node.secret ?? []).length > 0;
}
