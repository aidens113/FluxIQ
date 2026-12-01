// Reads Core's declaration (`server.outstanding_commands`) off the wire. A
// declaration is all or nothing: one entry the client cannot read would be an
// id it forgets while Core may still ask about it, so a payload with any entry
// out of shape is not a declaration at all, and nothing is forgotten.

import type { ClientGatewayOutstandingCommand, ClientGatewayOutstandingCommands } from "@fluxiq/contracts/client-gateway";

export function clientGatewayReadDeclaration(payload: unknown): ClientGatewayOutstandingCommands | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const { sessionId, commands } = payload as Record<string, unknown>;
  if (typeof sessionId !== "string" || !Array.isArray(commands)) return undefined;
  const read: ClientGatewayOutstandingCommand[] = [];
  for (const entry of commands) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const { commandId, sessionId: sentOn } = entry as Record<string, unknown>;
    if (typeof commandId !== "string" || typeof sentOn !== "string") return undefined;
    read.push({ commandId, sessionId: sentOn });
  }
  return { sessionId, commands: read };
}
