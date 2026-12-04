import type { ClientGatewayEvent, ClientGatewayEventHandler } from "@fluxiq/contracts/client-gateway";

/** Fan-out of gateway events to every subscribed handler. */
export class ClientGatewayEventBus {
  private readonly handlers = new Set<ClientGatewayEventHandler>();

  subscribe(handler: ClientGatewayEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Every handler hears the event, whatever another makes of it; what the first of them threw is thrown once all have. */
  async emit(event: ClientGatewayEvent): Promise<void> {
    const heard = await Promise.allSettled([...this.handlers].map(async (handler) => await handler(event)));
    const failed = heard.find((each) => each.status === "rejected");
    if (failed) throw failed.reason;
  }
}
