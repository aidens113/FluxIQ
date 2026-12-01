import type { ClientGatewayOutstandingCommand } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayAuditLog } from "../audit-log.ts";
import type { ClientGatewayTransport } from "../transport.ts";
import type { InternalSession } from "../types.ts";
import { clientGatewaySessionAnswersReconcile } from "./session-answers.ts";

// Telling a client, as one of its sessions becomes ready and before any command
// on it, every earlier command Core may still ask it about
// (`server.outstanding_commands`), with the session each went on. The client
// forgets everything it kept from before this session that the declaration
// does not name, so what a client keeps is bounded by what Core can still ask,
// even when Core restarted and forgot what it sent, or the client was away
// while its commands closed. Nothing about an absent client is kept in Core:
// its next declaration covers every command that closed while it was gone.
//
// The caller reads `commands` from its ledger as it stands at that moment and
// hands them over in the same turn, so a command still open then is named, and
// its retirement, if it closes later, follows on this session after the
// declaration. A declaration that cannot be sent is dropped: the client then
// keeps what it had, which errs toward knowing too much, never toward
// answering `not_seen` for a command it had.

type Deps = {
  transport: ClientGatewayTransport;
  audit: ClientGatewayAuditLog;
  /** Hears that the declaration went out, so every command it leaves out counts as told on this session. */
  told?: (session: InternalSession) => void;
};

/**
 * Sends `server.outstanding_commands` to `session`, naming `commands`, when the
 * session said it answers reconcile questions; a session that did not hears
 * nothing. Never throws: the message is put on the wire, or dropped, before the
 * first await, and a failed send is swallowed.
 */
export async function clientGatewayDeclareOutstandingCommands(deps: Deps, session: InternalSession, commands: readonly ClientGatewayOutstandingCommand[]): Promise<void> {
  if (!clientGatewaySessionAnswersReconcile(session)) return;
  try {
    const payload = { sessionId: session.sessionId, commands: commands.map((command) => ({ commandId: command.commandId, sessionId: command.sessionId })) };
    await deps.transport.send(session.sessionId, deps.transport.message("server.outstanding_commands", payload, session));
  } catch {
    // best-effort: an undelivered declaration leaves the client keeping everything it had, and its next session hears a new one.
    return;
  }
  deps.told?.(session);
  deps.audit.record("command.outstanding_declared", "The client was told which earlier commands Core may still ask about, so it may forget the rest.", { sessionId: session.sessionId, count: commands.length });
}
