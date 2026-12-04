import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/runtime";
import { CLIENT_GATEWAY_COMMAND_RUNNING_CODE } from "../../../client-gateway/service/lost-answer/index.ts";

/**
 * Whether a failed attempt's client says its command is still running: its
 * answer was lost, and when the client gateway asked the client by command id
 * (`client-gateway/service/command-reconcile/reconciled-result.ts`) the client
 * said it had not finished. Such a command is never made again while it runs,
 * whatever the act and whatever a look at the page shows: a second one could do
 * it twice, and a look that shows nothing of it yet proves nothing of what has
 * not ended (`./assess.ts`, `./effect-check.ts`).
 */
export function automationStudioCommandStillRunning(failure: Pick<AutomationStudioFailureRecord, "code"> | undefined): boolean {
  return failure?.code === CLIENT_GATEWAY_COMMAND_RUNNING_CODE;
}
