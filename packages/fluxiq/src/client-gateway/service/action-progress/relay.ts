import type { ClientGatewayActionProgress } from "@fluxiq/contracts/client-gateway";

/** Hears a running command's progress, already read into the contract's shape and checked to belong to a command Core awaits. */
export type ClientGatewayActionProgressListener = (progress: ClientGatewayActionProgress) => void;

/** What a dispatcher subscribes to (`ClientGatewayService.actionProgress`): every relayed progress; returns the unsubscribe. */
export type ClientGatewayActionProgressPort = { subscribe(listener: ClientGatewayActionProgressListener): () => void };

/**
 * Hands a client's `client.action_progress` to whoever dispatched the command
 * (t1099): the runtime transport, which says it as a status on the unit of
 * work that sent it. Not a gateway event: it is display only, nothing waits on
 * it, and no listener of the event bus applies it. A listener that throws is
 * ignored, so a progress can never fail the client's message or another
 * listener.
 */
export class ClientGatewayActionProgressRelay implements ClientGatewayActionProgressPort {
  private readonly listeners = new Set<ClientGatewayActionProgressListener>();

  subscribe(listener: ClientGatewayActionProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(progress: ClientGatewayActionProgress): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(progress);
      } catch { /* best-effort: a status line must never fail the command it reports on */ }
    }
  }
}
