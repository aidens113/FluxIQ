import type { JsonObject } from "../../../core/index.ts";

/** What a domain says Core holds for a session: each item a state update payload (`{ metadata, state }`). */
export type ClientGatewayTraceHolder = (sessionId: string) => readonly JsonObject[];

/**
 * The domains that say what Core already holds for a session, which a trace that claims the session
 * records with the claim (`./tap.ts`, `holdsOf`). It is what a domain's latest view of a session is
 * read from: the client sent it before the claim, so no recorded message carries it, and the client
 * is never asked for it.
 */
export class ClientGatewayTraceHolders {
  private readonly holders = new Set<ClientGatewayTraceHolder>();

  /** Adds a holder; the returned function takes it back. */
  add(holder: ClientGatewayTraceHolder): () => void {
    this.holders.add(holder);
    return () => this.holders.delete(holder);
  }

  /** Everything the holders hold for the session. A holder that throws is not caught here. */
  of(sessionId: string): readonly JsonObject[] {
    return [...this.holders].flatMap((holder) => holder(sessionId));
  }
}
