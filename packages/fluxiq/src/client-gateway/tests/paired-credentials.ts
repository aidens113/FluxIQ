import type { ClientGatewayService } from "../index.ts";

const kept = new WeakMap<ClientGatewayService, Map<string, string>>();

/**
 * The credential each test client was last sent by a gateway, so a client that
 * comes back is the one that was paired, and not another that says its client id.
 */
export const pairedCredentials = {
  /** Kept as the client's, where a message it was sent carries one. */
  keep(gateway: ClientGatewayService, clientId: string, sent: { type: string; payload: unknown }): void {
    if (sent.type !== "server.session_ready") return;
    const of = kept.get(gateway) ?? new Map<string, string>();
    kept.set(gateway, of.set(clientId, (sent.payload as { token: string }).token));
  },
  /** What the client's hello carries. */
  hello(gateway: ClientGatewayService, clientId: string): { token?: string } {
    const token = kept.get(gateway)?.get(clientId);
    return token === undefined ? {} : { token };
  }
};
