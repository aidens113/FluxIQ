// The line of operation a trace's recorded operations ran on (t1142): the sessions, in recorded
// order, that one client held one after another while the trace was recorded. A client may lose
// its connection in the middle of a run and come back under a new session; the run goes on, and
// its recording then holds operations sent to two sessions. They are one line only when the
// recording itself proves it, each point from its own records:
//
// - **The same client.** Each session's claim record (`session.claimed`, written when the trace
//   first sent to the session) names the paired client Core held the session as
//   (`pairedClient`, the trace's own reference to it), and they are equal. A client id is whatever a client says of itself, so
//   it proves nothing here; a session whose claim names no paired client cannot be named.
// - **The same environment.** Each claim's public view declares the same domain.
// - **One ended before the next opened.** A session opens when Core makes it ready
//   (`server.session_ready`), else, for one the trace met already ready, when the trace first sent
//   to it. Each session of the line but the last has a `session.disconnected` record, before the
//   next one opened. So at no point could two sessions of the line both take an operation.
// - **In order.** No operation went back to an earlier session.
//
// Anything else is refused in plain words: two clients, sessions that overlap, a session the
// recording cannot name. Never "there were several, take the first".
//
// With no recorded operation, the line is the trace's one session, or none.

import { CLIENT_GATEWAY_TRACE_LIFECYCLE_EVENTS } from "../service/index.ts";
import { clientGatewayTraceEventSessionBound } from "../trace-replay/index.ts";
import type { ClientGatewayTraceEvent } from "../trace/index.ts";
import type { ClientGatewayTraceRecordedOperation, ClientGatewayTraceSessionLine } from "./types.ts";

/** What the recording says of one session, each by the sequence it was recorded at. */
type SessionRecords = {
  /** Its claim record: the paired client and the domain Core held it as; `null` where the record names none. */
  claim?: { sequence: number; pairedClient: string | null; domainId: string | null };
  /** When Core made it ready. */
  readyAt?: number;
  endedAt?: number;
};

export function clientGatewayTraceSessionLine(events: readonly ClientGatewayTraceEvent[], operations: readonly ClientGatewayTraceRecordedOperation[]): ClientGatewayTraceSessionLine {
  const order: (string | undefined)[] = [];
  for (const operation of operations) if (!order.includes(operation.session)) order.push(operation.session);
  const [first] = order;
  if (order.length <= 1 && first !== undefined) return line([first]);
  if (order.length <= 1) {
    // A host's own stream belongs to no session (`../trace-replay/session-references/session-bound.ts`), so it never makes a second one.
    const sessions = new Set(events.filter(clientGatewayTraceEventSessionBound).map((event) => event.session));
    const [single] = sessions;
    return line(sessions.size === 1 && single !== undefined ? [single] : []);
  }
  const sessions = order.filter((session): session is string => session !== undefined);
  if (sessions.length !== order.length) return refused("some of the trace's operations name no session and others do");
  let reached = 0;
  for (const operation of operations) {
    const at = sessions.indexOf(operation.session ?? "");
    if (at < reached) return refused(`the trace's operations went back to ${sessions[at]} after ${sessions[reached]} had taken over, so they are not one client's line of operation`);
    reached = at;
  }
  const records = sessionRecords(events);
  const [opening, ...later] = sessions.map((session) => ({ session, ...records.get(session) }));
  if (opening === undefined) return line([]);
  let before = opening;
  for (const each of [opening, ...later]) {
    if (each.claim === undefined || each.claim.pairedClient === null) return refused(`the trace's operations went to ${sessions.length} sessions, and it does not say which paired client ${each.session} was, so they cannot be shown to be one client`);
    if (each.claim.domainId === null) return refused(`the trace's operations went to ${sessions.length} sessions, and it does not say which environment ${each.session} was a client of`);
  }
  for (const next of later) {
    if (next.claim!.pairedClient !== before.claim!.pairedClient) return refused(`the trace's operations went to two clients: ${before.session} and ${next.session} were paired as different clients`);
    if (next.claim!.domainId !== before.claim!.domainId) return refused(`the trace's operations went to clients of two environments: ${before.session} and ${next.session} declared different domains`);
    const opened = Math.min(next.readyAt ?? Number.POSITIVE_INFINITY, next.claim!.sequence);
    if (before.endedAt === undefined || before.endedAt > opened) return refused(`${before.session} was still open when ${next.session} opened, so the trace's operations went to two sessions at once`);
    before = next;
  }
  return line(sessions);
}

function line(sessions: readonly string[]): ClientGatewayTraceSessionLine {
  return Object.freeze({ status: "line", sessions: Object.freeze([...sessions]) });
}

function refused(detail: string): ClientGatewayTraceSessionLine {
  return Object.freeze({ status: "refused", detail });
}

function sessionRecords(events: readonly ClientGatewayTraceEvent[]): Map<string, SessionRecords> {
  const records = new Map<string, SessionRecords>();
  for (const event of events) {
    if (event.session === undefined || !clientGatewayTraceEventSessionBound(event)) continue;
    const held = records.get(event.session) ?? {};
    records.set(event.session, held);
    const value = event.payload.encoding === "json" ? event.payload.value : null;
    if (event.kind === "outbound" && event.messageType === "server.session_ready") held.readyAt ??= event.sequence;
    if (event.kind !== "lifecycle" || !isRecord(value)) continue;
    if (event.messageType === "session.disconnected") held.endedAt ??= event.sequence;
    if (event.messageType !== CLIENT_GATEWAY_TRACE_LIFECYCLE_EVENTS.sessionClaimed || held.claim !== undefined) continue;
    const view = isRecord(value.view) ? value.view : {};
    const metadata = isRecord(view.metadata) ? view.metadata : {};
    held.claim = { sequence: event.sequence, pairedClient: text(value.pairedClient), domainId: text(metadata.domainId) };
  }
  return records;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
