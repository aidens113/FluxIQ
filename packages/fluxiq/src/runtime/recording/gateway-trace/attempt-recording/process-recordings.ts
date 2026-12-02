import { AutomationStudioGatewayTraceAttemptRecordings } from "./recordings.ts";

/**
 * The process's attempt recordings: the host hands the client gateway their source
 * (`programs/_shared/runtime.ts`), and the service records each exploring or repairing attempt
 * through them (`framework/automation-service/service/flow-recordings/`). One per process, as the
 * gateway's trace tap is; each attempt's frame is its own async context, so attempts never share.
 */
export const automationStudioGatewayTraceAttemptRecordings = new AutomationStudioGatewayTraceAttemptRecordings();
