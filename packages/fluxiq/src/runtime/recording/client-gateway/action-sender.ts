import type { ClientGatewayService, ClientGatewaySession } from "../../../client-gateway/index.ts";

/**
 * Whose recording an action's result belongs to, read before the action is dispatched: the client may come back on a
 * newer session before the result arrives, and its old one is gone by then. Read before, and never a throw, so nothing
 * stands between an action that was sent and whoever waits for its result; a session the gateway does not know is the
 * gateway's to refuse, and until it has there is no sender. A channel-scoped session's answer is replayed or scripted,
 * so it has none: it is never taken in as a live observation.
 */
export function automationStudioActionSender(gateway: Pick<ClientGatewayService, "isScopedSession" | "snapshot">, sessionId: string): ClientGatewaySession | undefined {
  return gateway.isScopedSession(sessionId) ? undefined : gateway.snapshot().sessions.find((session) => session.sessionId === sessionId);
}
