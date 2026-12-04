import type { InternalSession } from "../types.ts";

/**
 * Who a command went to, and who may answer for it: the paired client behind the
 * session, whichever session it reconnects on, or the session alone where it is
 * paired as none (one attached under a channel scope). Never the client id, which
 * is whatever a client says of itself.
 */
export function clientGatewayCommandClient(session: Pick<InternalSession, "sessionId" | "trustedClientId">): string {
  return session.trustedClientId === undefined ? `session:${session.sessionId}` : `paired:${session.trustedClientId}`;
}
