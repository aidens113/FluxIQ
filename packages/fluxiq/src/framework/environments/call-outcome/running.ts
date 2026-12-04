import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { CLIENT_GATEWAY_COMMAND_RUNNING_CODE } from "../../../client-gateway/index.ts";

/** Whether a lost call's client said it is still running, by the failure its reading left: it is never made again then, and a view that shows nothing of it proves nothing. */
export function environmentCallRunning(failure: Pick<AutomationStudioFailureRecord, "code"> | undefined): boolean {
  return failure?.code === CLIENT_GATEWAY_COMMAND_RUNNING_CODE;
}
