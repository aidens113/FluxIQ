// What a recorded message says the client showed, read by the domain (`sightOf`). Three
// messages can: what Core already held for the session when the trace claimed it
// (`session.claimed`, `held`), which no recorded message carries; a state update the client
// sent; and the answer to a command. A state update that was withheld at capture leaves what
// the client shows unknown, never what it showed before.

import type { ClientGatewayTraceRecordedPayload } from "../trace-matcher/index.ts";
import { readClientGatewayTraceInboundText } from "../trace-replay/index.ts";
import type { ClientGatewayTraceEvent } from "../trace/index.ts";
import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateSaid, ClientGatewayTraceStateSight } from "./types.ts";
import { clientGatewayTraceStateReadableInboundEvent } from "./incidental-redaction.ts";

/** What `event` says the client shows: a sight, `null` where it changed to something that cannot be read, `undefined` where it says nothing of it. */
export function clientGatewayTraceStateSightAt(event: ClientGatewayTraceEvent, domain: Pick<ClientGatewayTraceStateDomain, "sightOf">): ClientGatewayTraceStateSight | null | undefined {
  if (domain.sightOf === undefined) return undefined;
  if (event.kind === "lifecycle" && event.messageType === "session.claimed") {
    const message = event.payload.encoding === "json" ? event.payload.value : null;
    const held = isRecord(message) && Array.isArray(message.held) ? (message.held as readonly unknown[]) : [];
    let sight: ClientGatewayTraceStateSight | undefined;
    for (const payload of held) if (isRecord(payload)) sight = domain.sightOf({ from: "update", payload }) ?? sight;
    return sight;
  }
  const from = event.kind !== "inbound" ? undefined : fromOf(event.messageType);
  if (from === undefined) return undefined;
  const rawRead = readClientGatewayTraceInboundText(event);
  const read = "gap" in rawRead ? clientGatewayTraceStateReadableInboundEvent(event) ?? rawRead : rawRead;
  if ("gap" in read) return from === "update" ? null : undefined;
  const payload = payloadOf(read.text);
  return payload === undefined ? undefined : domain.sightOf({ from, payload });
}

function fromOf(messageType: string | null): ClientGatewayTraceStateSaid["from"] | undefined {
  return messageType === "client.state_update" ? "update" : messageType === "client.action_result" ? "answer" : undefined;
}

function payloadOf(text: string): ClientGatewayTraceRecordedPayload | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  return isRecord(value) && isRecord(value.payload) ? value.payload : undefined;
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
