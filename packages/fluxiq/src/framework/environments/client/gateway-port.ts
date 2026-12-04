import type { ClientGatewayService } from "../../../client-gateway/index.ts";
import type { EnvironmentClientPort } from "./port.ts";
import { environmentCommandSend } from "./send.ts";

/**
 * The client port over one client gateway itself, rather than a FluxIQ
 * instance's (`./fluxiq-port.ts`): the offline engine's own gateway, whose one
 * session is a recording standing in for the client (`../offline/`). A command
 * goes straight to the gateway, since nothing a recording answers is a live
 * observation to keep.
 */
export function environmentGatewayPort(gateway: Pick<ClientGatewayService, "snapshot" | "onEvent" | "executeAction">): EnvironmentClientPort {
  return {
    sessions: () => gateway.snapshot().sessions,
    onEvent: (handler) => gateway.onEvent(handler),
    execute: async (sessionId, command, options) => options
      ? await environmentCommandSend.required(() => gateway.executeAction(sessionId, command, options).result)
      : await environmentCommandSend.plain(() => gateway.executeAction(sessionId, command).result)
  };
}
