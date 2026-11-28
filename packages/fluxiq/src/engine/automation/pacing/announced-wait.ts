import type { ClientGatewayActivityStatus } from "@fluxiq/contracts/client-gateway";
import { emitAutomationStudioActivityStatus } from "../../../runtime/activity/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../index.ts";
import { automationStudioRunWait } from "./run-wait.ts";

/** A wait shorter than this is not worth a person's attention, so it announces nothing. */
export const AUTOMATION_STUDIO_ANNOUNCED_WAIT_MIN_MS = 400;

/**
 * A run's own wait (`./run-wait.ts`), told to the person as it is taken (t1099):
 * a status-only event before it says what the run waits on (`kind` and Core's
 * short `text`, with the length in whole seconds), and one that ends the status
 * after it, whichever way the wait ends, so nothing is left showing once the
 * work moves on. A wait under 400 ms announces nothing and is taken as it was.
 * No chat row is added; the step row that follows is the step's own.
 */
export async function automationStudioAnnouncedWait(
  options: Pick<AutomationStudioGraphExecutionOptions, "delay" | "signal">,
  waitMs: number,
  say: { kind: Extract<ClientGatewayActivityStatus["kind"], "humanness" | "site_pace" | "retrying">; label: string; text?: string }
): Promise<void> {
  const announced = waitMs >= AUTOMATION_STUDIO_ANNOUNCED_WAIT_MIN_MS;
  if (announced) emitAutomationStudioActivityStatus({ label: say.label, status: { kind: say.kind, ...(say.text ? { text: say.text } : {}), seconds: Math.max(1, Math.round(waitMs / 1000)) } });
  try {
    await automationStudioRunWait(options, waitMs);
  } finally {
    if (announced) emitAutomationStudioActivityStatus({ label: say.label, status: null });
  }
}
