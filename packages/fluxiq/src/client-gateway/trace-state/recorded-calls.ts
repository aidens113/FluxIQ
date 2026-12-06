// A trace's commands and their answers, read off its events: every recorded
// `server.execute_action` in delivery order, each with the `client.action_result`
// that names it. Read the same way from an exploration and from a Flow's live run.
//
// **A lost answer has an answer too**: what the run was told when Core's wait ran out and the
// client was asked what became of the command (the gateway's own `answer_never_came` record,
// `result`). It is read as the command's answer, as the run read it, unless the client's came first.
//
// `firstChild` is where the trace first opened a child episode: a build's first
// trial. Everything before it is the closest thing a saved build has to one
// exploration.
//
// With what the client showed (`./shown.ts`), each call also says what it showed when the
// command was sent and what it showed by the next command to it (or the trace's end). Core's
// bookkeeping commands count as commands here: what the client showed by then is what the call
// led to.
//
// **A client that left and came back** is one client on the trace's line of sessions
// (`../trace-matcher/session-line.ts`). What it showed is each session's own: nothing a session
// showed is what the next one showed. So the last call before it left led to what it showed where
// it came back, and a call made there before it had shown anything there says so (`unseen`): the
// recording does not hold what the client showed then.

import { readClientGatewayTraceOperation, type ClientGatewayTraceRecordedPayload } from "../trace-matcher/index.ts";
import { readClientGatewayTraceInboundText } from "../trace-replay/index.ts";
import type { ClientGatewayTraceEvent } from "../trace/index.ts";
import type { ClientGatewayTraceStateShown } from "./shown.ts";
import type { ClientGatewayTraceStateRecordedCall, ClientGatewayTraceStateSight } from "./types.ts";
import { clientGatewayTraceStateReadableInboundEvent } from "./incidental-redaction.ts";

const INCIDENTAL_OUTBOUND_PATH = /^\/payload\/metadata(?:\/|$)/u;

export type ClientGatewayTraceStateRecordedCalls = {
  readonly calls: readonly ClientGatewayTraceStateRecordedCall[];
  readonly firstChild: number | null;
};

export function clientGatewayTraceStateRecordedCalls(events: readonly ClientGatewayTraceEvent[], shown?: ClientGatewayTraceStateShown, sessions: readonly string[] = []): ClientGatewayTraceStateRecordedCalls {
  const calls: Mutable[] = [];
  const byCommand = new Map<string, Mutable>();
  let firstChild: number | null = null;
  const sights = new Map<string | undefined, ClientGatewayTraceStateSight | null>();
  const lastOf = new Map<string | undefined, Mutable>();
  /** One name for every session of the line: the client's own, whichever of them it holds. */
  const [firstSession, ...cameBackOn] = sessions;
  const clientOf = (session: string | undefined): string | undefined => (session !== undefined && cameBackOn.includes(session) ? firstSession : session);
  for (const event of events) {
    const said = shown?.at(event.sequence);
    if (said !== undefined) sights.set(event.session, said);
    if (event.kind === "control" && event.messageType === "control.child_episode_opened" && firstChild === null) firstChild = event.sequence;
    if (event.kind === "outbound" && event.messageType === "server.execute_action") {
      const message = event.payload.encoding === "json" ? event.payload.value : null;
      const payload = isRecord(message) ? message.payload : null;
      const operation = readClientGatewayTraceOperation(payload);
      const commandId = isRecord(payload) ? payload.commandId : undefined;
      const metadata = isRecord(payload) ? payload.metadata : undefined;
      const callId = isRecord(metadata) && typeof metadata.callId === "string" ? metadata.callId : null;
      const call: Mutable = { ordinal: calls.length, sequence: event.sequence, operation, callId, answer: null, latencyMs: null, redacted: event.redactions.some((redaction) => !INCIDENTAL_OUTBOUND_PATH.test(redaction.path)), issuedAt: event.time.logicalMs, ...(shown === undefined ? {} : { before: sights.get(event.session) ?? null, after: null }) };
      if (shown !== undefined && event.session !== undefined && cameBackOn.includes(event.session) && !sights.has(event.session)) call.unseen = true;
      const last = lastOf.get(clientOf(event.session));
      if (last?.after !== undefined) last.after = sights.get(event.session) ?? null;
      lastOf.set(clientOf(event.session), call);
      calls.push(call);
      if (typeof commandId === "string") byCommand.set(commandId, call);
      continue;
    }
    if (event.kind === "synthesized") {
      const lost = lostAnswer(event);
      const call = lost === undefined || event.correlation.commandId === null ? undefined : byCommand.get(event.correlation.commandId);
      if (call !== undefined && call.answer === null && !call.redacted) {
        call.answer = lost!;
        call.latencyMs = event.time.logicalMs - call.issuedAt;
      }
      continue;
    }
    if (event.kind !== "inbound" || event.messageType !== "client.action_result") continue;
    const rawRead = readClientGatewayTraceInboundText(event);
    const incidental = "gap" in rawRead ? clientGatewayTraceStateReadableInboundEvent(event) : undefined;
    const read = "gap" in rawRead ? incidental ?? rawRead : rawRead;
    if ("gap" in read) {
      const held = event.correlation.commandId === null ? undefined : byCommand.get(event.correlation.commandId);
      if (held) held.redacted = true;
      continue;
    }
    const payload = answerPayload(read.text);
    if (payload === undefined) continue;
    const call = typeof payload.commandId === "string" ? byCommand.get(payload.commandId) : undefined;
    if (call === undefined || call.answer !== null) continue;
    call.answer = payload;
    call.latencyMs = event.time.logicalMs - call.issuedAt;
    if (event.redactions.length > 0 && incidental === undefined) call.redacted = true;
  }
  const endOn = sessions.at(-1);
  for (const [client, last] of lastOf) if (last.after !== undefined) last.after = sights.get(client !== undefined && client === firstSession ? endOn : client) ?? null;
  return { calls: calls.map(({ issuedAt: _issuedAt, ...call }) => Object.freeze(call)), firstChild };
}

type Mutable = {
  ordinal: number;
  sequence: number;
  operation: ClientGatewayTraceStateRecordedCall["operation"];
  callId: string | null;
  answer: ClientGatewayTraceRecordedPayload | null;
  latencyMs: number | null;
  redacted: boolean;
  issuedAt: number;
  unseen?: true;
  before?: ClientGatewayTraceStateSight | null;
  after?: ClientGatewayTraceStateSight | null;
};

/** What the run was told of a command whose answer never came, where `event` is that record. */
function lostAnswer(event: ClientGatewayTraceEvent): ClientGatewayTraceRecordedPayload | undefined {
  const value = event.payload.encoding === "json" ? event.payload.value : null;
  return isRecord(value) && value.outcome === "answer_never_came" && isRecord(value.result) ? value.result : undefined;
}

function answerPayload(text: string): ClientGatewayTraceRecordedPayload | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (!isRecord(value)) return undefined;
  return isRecord(value.payload) ? value.payload : undefined;
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
