import type { ClientGatewayTraceJsonValue } from "../../../../client-gateway/index.ts";
import { AutomationStudioGatewayTraceRecordingInputs } from "../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import type { AutomationStudioAnswerFirstOfflineInput } from "./offline-input.ts";

const INPUTS = new WeakMap<AutomationStudioAnswerFirstOfflineInput, Readonly<Record<string, ClientGatewayTraceJsonValue>>>();

/** Notes non-secret Flow `inputs` for the attempt whose offline input is `offline`. */
export function automationStudioFlowRecordingNoteInputs(offline: AutomationStudioAnswerFirstOfflineInput, inputs: unknown): void {
  const clean = AutomationStudioGatewayTraceRecordingInputs.nonSecret(inputs);
  if (clean !== undefined) INPUTS.set(offline, clean);
}

/** Returns the non-secret Flow inputs noted for `offline`, if any. */
export function automationStudioFlowRecordingInputsOf(offline: AutomationStudioAnswerFirstOfflineInput): Readonly<Record<string, ClientGatewayTraceJsonValue>> | undefined {
  return INPUTS.get(offline);
}
