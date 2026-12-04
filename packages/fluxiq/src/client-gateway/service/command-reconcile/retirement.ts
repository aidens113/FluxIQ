import type { ClientGatewayAuditLog } from "../audit-log.ts";
import type { ClientGatewaySessionRegistry } from "../sessions.ts";
import type { ClientGatewayTransport } from "../transport.ts";
import type { InternalSession } from "../types.ts";
import { clientGatewayCommandClient } from "./command-client.ts";
import { clientGatewaySessionAnswersReconcile } from "./session-answers.ts";

// Telling a client which of the commands it was sent are settled for good
// (`server.retire_commands`), so it can forget exactly those and nothing else.
// A client that answers reconcile questions keeps, for every command it
// received, what it needs to answer one, and it keeps it until it hears this,
// or until a declaration on a new session does not name it
// (`./declaration.ts`): there is no count and no timer on its side.
//
// A command is retired once Core has closed it -- its result taken, its
// reconcile answer taken, or its outcome called uncertain -- because after that
// Core never asks about it again and never sends it again. Only a command sent
// to a session that said it answers reconcile questions is retired. The
// retirement goes at once to a live ready session of that client that answers
// such questions. With none, or when the send fails, nothing is kept: the
// declaration the client hears on its next ready session leaves the command
// out, which tells it the same thing, and holds true across a Core restart,
// which a list kept here would not survive. A client that dropped the message
// keeps the id until that declaration, which errs toward knowing too much,
// never toward answering `not_seen` for a command it had. A client that
// applied a retirement or a declaration acknowledges it
// (`client.commands_forgotten`), and only then does Core forget what it kept to
// file a late result for a command it gave up on (`../command-history.ts`).

type Deps = {
  sessions: ClientGatewaySessionRegistry;
  transport: ClientGatewayTransport;
  audit: ClientGatewayAuditLog;
  /**
   * Hears the commands a session is about to be told are settled, just before
   * the message goes out, so the client's acknowledgement of it
   * (`client.commands_forgotten`) cannot arrive before Core knows what it
   * acknowledges. A send that then fails is never acknowledged.
   */
  retiring?: (sessionId: string, commandIds: readonly string[]) => void;
};

export class ClientGatewayCommandRetirement {
  private closed = false;

  constructor(private readonly deps: Deps) {}

  /** `commandId`, sent to `client` (`clientGatewayCommandClient`), is settled for good: a live ready session of the client is told now, or nobody is. */
  retire(client: string, commandId: string): void {
    if (this.closed) return;
    const session = this.readySession(client);
    if (session === undefined) return;
    void this.send(session, [commandId]);
  }

  /** The gateway is closing: nothing more is sent. */
  stopRetiring(): void {
    this.closed = true;
  }

  private async send(session: InternalSession, commandIds: string[]): Promise<void> {
    try {
      // A session that has just become ready hears its declaration first (`../sessions.ts`, ready gate).
      this.deps.sessions.passReadyGate(session);
      this.deps.retiring?.(session.sessionId, commandIds);
      await this.deps.transport.send(session.sessionId, this.deps.transport.message("server.retire_commands", { commandIds }, session));
    } catch {
      // best-effort: not sent, and not kept; the client's next declaration leaves these commands out.
      return;
    }
    this.deps.audit.record("command.retired", "The client was told which commands are settled for good, so it may forget them.", { sessionId: session.sessionId, count: commandIds.length });
  }

  private readySession(client: string): InternalSession | undefined {
    return this.deps.sessions.list().find((session) => session.status === "ready" && session.disconnectedAt === undefined && clientGatewayCommandClient(session) === client && clientGatewaySessionAnswersReconcile(session));
  }
}
