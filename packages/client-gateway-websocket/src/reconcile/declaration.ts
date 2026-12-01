// What Core's declaration (`server.outstanding_commands`) lets a client forget.
// The declaration names every earlier command Core may still ask about, with
// the session each was sent on. Anything the client keeps from before the
// declaring session that it does not name is something Core will never ask
// about again, so it can go. Kept whatever the declaration says:
//
//  - anything from a session the declaration spares (the declaring session,
//    a session open when it became ready, one ready since:
//    `./held-sessions.ts`);
//  - a command running here now, which may have arrived during the
//    declaration itself;
//  - a command or session the declaration names.
//
// A value with no session (kept by an older build) is from before.

import type { ClientGatewayOutstandingCommands } from "@fluxiq/contracts/client-gateway";

/** Which kept command ids and session records a declaration lets go. */
export type ClientGatewayUndeclared = {
  command(commandId: string, sessionId: string | undefined): boolean;
  session(sessionId: string): boolean;
};

export function clientGatewayUndeclared(
  declaration: ClientGatewayOutstandingCommands,
  spared: ReadonlySet<string>,
  running: ReadonlySet<string>
): ClientGatewayUndeclared {
  const namedCommands = new Set(declaration.commands.map((command) => command.commandId));
  const namedSessions = new Set(declaration.commands.map((command) => command.sessionId));
  return {
    command: (commandId, sessionId) => !namedCommands.has(commandId) && !running.has(commandId) && (sessionId === undefined || !spared.has(sessionId)),
    session: (sessionId) => !namedSessions.has(sessionId) && !spared.has(sessionId)
  };
}
