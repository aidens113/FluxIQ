import type { FluxIQ } from "../../index.ts";
import type { EnvironmentClientPort } from "./port.ts";

/**
 * The client port over a FluxIQ instance's own gateway. Commands go through
 * Automation Studio's bridge, as every domain's do, so an open recording also
 * keeps the client's answer.
 */
export function environmentClientPort(fluxiq: FluxIQ): EnvironmentClientPort {
  return {
    sessions: () => fluxiq.programs.clientGateway.snapshot().sessions,
    onEvent: (handler) => fluxiq.programs.clientGateway.onEvent(handler),
    async execute(sessionId, command, options) {
      if (!options) return { status: "answered", result: await fluxiq.programs.automationStudioClientGateway.executeAction(sessionId, command) };
      const durable = await fluxiq.programs.automationStudioClientGateway.executeAction(sessionId, command, options);
      if (durable.status === "completed") return { status: "answered", result: durable.result };
      return { status: "unanswered", code: durable.status === "refused_unsent" ? durable.refusal.code : durable.status };
    }
  };
}
