import { AsyncResource } from "node:async_hooks";
import type { ClientGatewayActivityStatus } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityStorage } from "../storage.ts";
import { emitAutomationStudioActivityStatus } from "./emit-status.ts";

/** Says a status on the unit of work it was bound in, from any async context (`bindAutomationStudioActivityStatus`). */
export type AutomationStudioActivityStatusBinding = {
  /** The label of the last row the unit had started when it was bound (its step or act), if any. */
  readonly startedLabel: string | undefined;
  emit(input: { label: string; status: ClientGatewayActivityStatus | null }): void;
};

/**
 * Captures the current unit of work, so a status can be said on it later from
 * outside its async context: a client's progress on a command arrives on the
 * socket's context, not the one that dispatched the command (t1099). The whole
 * async context is captured (`AsyncResource.bind`), so the event names the
 * same agent as the work's other events. `undefined` outside every unit of
 * work. What `emit` says follows `emitAutomationStudioActivityStatus`: the
 * unit's latest phase at the time it is said, nothing while the unit is still
 * pending, and it never throws.
 */
export function bindAutomationStudioActivityStatus(): AutomationStudioActivityStatusBinding | undefined {
  const frame = automationStudioActivityStorage.getStore();
  if (!frame) return undefined;
  const emit = AsyncResource.bind((input: { label: string; status: ClientGatewayActivityStatus | null }): void => {
    emitAutomationStudioActivityStatus(input);
  });
  return { startedLabel: frame.lastStartedLabel, emit };
}
