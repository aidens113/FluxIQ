import type { ClientGatewayService, ClientGatewaySession } from "../../../client-gateway/index.ts";

/**
 * Whose recording an action's result belongs to, read as the action is dispatched: the client may come back on a
 * newer session before the result arrives, and its old one is gone by then. A channel-scoped session's answer is
 * replayed or scripted, so it has none: it is never taken in as a live observation.
 */
export function automationStudioActionSender(gateway: Pick<ClientGatewayService, "isScopedSession">, sessionId: string, session: (sessionId: string) => ClientGatewaySession): ClientGatewaySession | undefined {
  return gateway.isScopedSession(sessionId) ? undefined : session(sessionId);
}
