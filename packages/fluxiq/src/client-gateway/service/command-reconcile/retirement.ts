import type { ClientGatewayAuditLog } from "../audit-log.ts";
import type { ClientGatewaySessionRegistry } from "../sessions.ts";
import type { ClientGatewayTransport } from "../transport.ts";
import type { InternalSession } from "../types.ts";
import { clientGatewaySessionAnswersReconcile } from "./session-answers.ts";

// Telling a client which of the commands it was sent are settled for good
// (`server.retire_commands`), so it can forget exactly those and nothing else.
// A client that answers reconcile questions keeps, for every command it
// received, what it needs to answer one, and it keeps it until it hears this:
// there is no count and no timer on its side, so this is the only way what it
// keeps stops growing.
//
// A command is retired once Core has closed it -- its result taken, its
// reconcile answer taken, or its outcome called uncertain -- because after that
// Core never asks about it again and never sends it again. Only a command sent
// to a session that said it answers reconcile questions is retired. The ids
// owed to a client are sent to a ready session of that client that answers
// such questions; when it has none, or the send fails, they stay owed and go
// out on its next ready session. An id sent once is no longer owed; a client
// that dropped the message keeps that id, which errs toward knowing too much,
// never toward answering `not_seen` for a command it had.

type Deps = {
  sessions: ClientGatewaySessionRegistry;
  transport: ClientGatewayTransport;
  audit: ClientGatewayAuditLog;
};

export class ClientGatewayCommandRetirement {
  private readonly owed = new Map<string, Set<string>>();
  private closed = false;

  constructor(private readonly deps: Deps) {}

  /** `commandId`, sent to `clientId`, is settled for good: the client is told as soon as it can be. */
  retire(clientId: string, commandId: string): void {
    if (this.closed) return;
    const ids = this.owed.get(clientId) ?? new Set<string>();
    ids.add(commandId);
    this.owed.set(clientId, ids);
    void this.flush(clientId);
  }

  /** Sends every id owed to `clientId` on a ready session of it that answers reconcile questions, when it has one. */
  async flush(clientId: string): Promise<void> {
    const ids = this.owed.get(clientId);
    if (this.closed || ids === undefined || ids.size === 0) return;
    const session = this.readySession(clientId);
    if (session === undefined) return;
    const commandIds = [...ids];
    for (const id of commandIds) ids.delete(id);
    if (ids.size === 0) this.owed.delete(clientId);
    try {
      await this.deps.transport.send(session.sessionId, this.deps.transport.message("server.retire_commands", { commandIds }, session));
    } catch {
      // Not sent: still owed, and sent on the client's next ready session.
      const again = this.owed.get(clientId) ?? new Set<string>();
      for (const id of commandIds) again.add(id);
      this.owed.set(clientId, again);
      return;
    }
    this.deps.audit.record("command.retired", "The client was told which commands are settled for good, so it may forget them.", { sessionId: session.sessionId, count: commandIds.length });
  }

  /** The gateway is closing: nothing more is sent. */
  stopRetiring(): void {
    this.closed = true;
    this.owed.clear();
  }

  private readySession(clientId: string): InternalSession | undefined {
    return this.deps.sessions.list().find((session) => session.status === "ready" && session.disconnectedAt === undefined && session.clientId === clientId && clientGatewaySessionAnswersReconcile(session));
  }
}
