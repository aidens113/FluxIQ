// The line of operation of a trace (t1142): the sessions, in recorded order, that one client held
// one after another while the trace was recorded. A client may lose its connection in the middle
// of a run and come back under a new session; the run goes on, and its recording then holds what
// was sent to two sessions: operations, and what became of a command whose answer was lost, asked
// of the client where it came back (`server.reconcile_command`). They are one line only when the
// recording itself proves it, each point from its own records:
//
// - **The same client.** Each session's claim record (`session.claimed`) names the paired client
//   Core held the session as (`pairedClient`, the trace's own reference to it), and they are
//   equal. A client id is whatever a client says of itself, so it proves nothing here; a session
//   whose claim names no paired client cannot be named.
// - **The same environment.** Each claim's public view declares the same domain.
// - **One ended before the next opened.** A session opens when Core makes it ready
//   (`server.session_ready`), else, for one the trace met already ready, when the trace claimed
//   it. Each session of the line but the last has a `session.disconnected` record, before the
//   next one opened. So at no point could two sessions of the line both be asked anything.
// - **In order.** Nothing was asked of an earlier session once a later one was.
//
// Sessions that were asked something and are not proven one line are refused in plain words: two
// clients, sessions that overlap, a session the recording cannot name. Never "there were several,
// take the first".
//
// A session the trace recorded and asked nothing of is the line's when the same records prove it
// (the client came back after the last command, or left again before the next): what it showed is
// then read with the rest. One they do not prove is another client's, and is left out.
//
// With nothing asked, the line is the trace's one session, or none.

import { CLIENT_GATEWAY_TRACE_LIFECYCLE_EVENTS } from "../service/index.ts";
import { clientGatewayTraceEventSessionBound } from "../trace-replay/index.ts";
import type { ClientGatewayTraceEvent } from "../trace/index.ts";
import type { ClientGatewayTraceSessionLine } from "./types.ts";

/** What Core asks of a client and the client answers: an operation, and what became of one whose answer never came. */
const ASKED: ReadonlySet<string> = new Set(["server.execute_action", "server.reconcile_command"]);

/** What the recording says of one session, each by the sequence it was recorded at. */
type SessionRecords = {
  session: string;
  /** Its claim record: the paired client and the domain Core held it as; `null` where the record names none. */
  claim?: { sequence: number; pairedClient: string | null; domainId: string | null };
  /** When Core made it ready. */
  readyAt?: number;
  endedAt?: number;
};

export function clientGatewayTraceSessionLine(events: readonly ClientGatewayTraceEvent[]): ClientGatewayTraceSessionLine {
  const questions = events.filter((event) => event.kind === "outbound" && ASKED.has(event.messageType ?? ""));
  const asked = new Set(questions.map((event) => event.session));
  const [first] = asked;
  if (first === undefined && asked.size <= 1) {
    // A host's own stream belongs to no session (`../trace-replay/session-references/session-bound.ts`), so it never makes a second one.
    const met = new Set(events.filter(clientGatewayTraceEventSessionBound).map((event) => event.session));
    const [only] = met;
    return line(met.size === 1 && only !== undefined ? [only] : []);
  }
  if (first === undefined || asked.has(undefined)) return refused("some of the trace's operations name no session and others do");
  const order = [...asked];
  let reached = 0;
  for (const question of questions) {
    const at = order.indexOf(question.session);
    if (at < reached) return refused(`the trace's operations went back to ${order[at]} after ${order[reached]} had taken over, so they are not one client's line of operation`);
    reached = at;
  }
  const records = sessionRecords(events);
  if (asked.size > 1) {
    for (const session of order) {
      const claim = records.get(session ?? "")?.claim;
      if (claim === undefined || claim.pairedClient === null) return refused(`the trace's operations went to ${asked.size} sessions, and it does not say which paired client ${session} was, so they cannot be shown to be one client`);
      if (claim.domainId === null) return refused(`the trace's operations went to ${asked.size} sessions, and it does not say which environment ${session} was a client of`);
    }
  }
  const sessions = [first];
  let before = records.get(first);
  const start = openedAt(before);
  const later = [...records.values()].filter((each) => each.session !== first && (asked.has(each.session) || openedAt(each) > start)).sort((left, right) => openedAt(left) - openedAt(right));
  for (const next of later) {
    const unproven = before === undefined ? "the trace records nothing of its first session" : whyNotNext(before, next);
    if (unproven === undefined) {
      sessions.push(next.session);
      before = next;
    } else if (asked.has(next.session)) return refused(unproven);
  }
  return line(sessions);
}

/** Why `next` is not shown to be the session the client of `before` held after it; `undefined` when it is. */
function whyNotNext(before: SessionRecords, next: SessionRecords): string | undefined {
  if (before.claim === undefined || before.claim.pairedClient === null || next.claim?.pairedClient !== before.claim.pairedClient) return `the trace's operations went to two clients: ${before.session} and ${next.session} were paired as different clients`;
  if (before.claim.domainId === null || next.claim.domainId !== before.claim.domainId) return `the trace's operations went to clients of two environments: ${before.session} and ${next.session} declared different domains`;
  if (before.endedAt === undefined || before.endedAt > openedAt(next)) return `${before.session} was still open when ${next.session} opened, so the trace's operations went to two sessions at once`;
  return undefined;
}

function openedAt(records: SessionRecords | undefined): number {
  return Math.min(records?.readyAt ?? Number.POSITIVE_INFINITY, records?.claim?.sequence ?? Number.POSITIVE_INFINITY);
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
    const held = records.get(event.session) ?? { session: event.session };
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
