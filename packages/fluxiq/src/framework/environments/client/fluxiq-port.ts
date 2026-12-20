import type { FluxIQ } from "../../index.ts";
import type { EnvironmentClientPort } from "./port.ts";
import { environmentCommandSend } from "./send.ts";

/**
 * The client port over a FluxIQ instance's own gateway. Commands go through
 * Automation Studio's bridge, as every domain's do, so an open recording also
 * keeps the client's answer.
 */
export function environmentClientPort(fluxiq: FluxIQ): EnvironmentClientPort {
  const bridge = () => fluxiq.programs.automationStudioClientGateway;
  return {
    sessions: () => fluxiq.programs.clientGateway.snapshot().sessions,
    onEvent: (handler) => fluxiq.programs.clientGateway.onEvent(handler),
    execute: async (sessionId, command, options) => options
      ? await environmentCommandSend.required(() => bridge().executeAction(sessionId, command, options))
      : await environmentCommandSend.plain(() => bridge().executeAction(sessionId, command)),
    sendPrepareHint: (sessionId, hint) => fluxiq.programs.clientGateway.prepareHints.send(sessionId, hint)
  };
}
