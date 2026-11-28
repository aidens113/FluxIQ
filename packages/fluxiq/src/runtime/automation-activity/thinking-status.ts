import type { ClientGatewayActivityPhase, ClientGatewayActivityThinkingRole } from "@fluxiq/contracts/client-gateway";
import { emitAutomationStudioActivityStatus } from "../activity/index.ts";

/**
 * Runs one AI model call under a status-only `thinking` status (t1099): a
 * client's live status line says what the call is for while it is in flight,
 * and the wait is ended once the call settles, however it settles, so nothing
 * is left showing after the work moved on. No chat row is added; the rows the
 * caller says afterwards stay as they were.
 */
export async function automationStudioWhileThinking<T>(input: { role: ClientGatewayActivityThinkingRole; label: string; phase: ClientGatewayActivityPhase }, call: () => Promise<T>): Promise<T> {
  emitAutomationStudioActivityStatus({ label: input.label, phase: input.phase, status: { kind: "thinking", role: input.role } });
  try {
    return await call();
  } finally {
    emitAutomationStudioActivityStatus({ label: input.label, phase: input.phase, status: null });
  }
}
