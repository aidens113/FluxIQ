// The sessions a client holds in this process, for Core's declaration of what
// it may still ask about (`server.outstanding_commands`). A declaration comes
// on a session as it becomes ready, and lets the client forget what it keeps
// from before that session. What was received on a session still open then,
// or on one that became ready since, is never "before": Core may still send
// on it and ask about it. So each open session keeps, until it ends, the
// sessions its declaration must leave alone.
//
// Memory only: a new process holds no session, and everything its storage
// kept from an earlier process is from before.

export class ClientGatewayHeldSessions {
  private readonly open = new Set<string>();
  /** For each open session: the sessions a declaration on it leaves alone. */
  private readonly sparedBy = new Map<string, Set<string>>();

  /** A session became ready. `false` when it was already open in this process. */
  ready(sessionId: string): boolean {
    if (this.open.has(sessionId)) return false;
    // A session ready after an earlier one is never "before" that earlier one's declaration.
    for (const spared of this.sparedBy.values()) spared.add(sessionId);
    this.sparedBy.set(sessionId, new Set([sessionId, ...this.open]));
    this.open.add(sessionId);
    return true;
  }

  /** The session closed: no declaration can come on it any more. */
  ended(sessionId: string): void {
    this.open.delete(sessionId);
    this.sparedBy.delete(sessionId);
  }

  isOpen(sessionId: string): boolean {
    return this.open.has(sessionId);
  }

  /** Every session open in this process now. */
  openSessions(): string[] {
    return [...this.open];
  }

  /**
   * The sessions a declaration on `sessionId` leaves alone: itself, every
   * session open when it became ready, and every session ready since. A
   * session never seen ready here spares itself and every session open now.
   */
  spared(sessionId: string): ReadonlySet<string> {
    return new Set(this.sparedBy.get(sessionId) ?? [sessionId, ...this.open]);
  }
}
