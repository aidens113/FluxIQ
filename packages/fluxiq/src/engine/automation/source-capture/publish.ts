import type { AutomationNodeExecutionResult } from "../../../components/automation/index.ts";
import type { AutomationStudioSourceCapturedEvent } from "./event.ts";
import { freezeAutomationStudioDatasetCaptureData, automationStudioDatasetCaptureProvenance as provenance } from "../records/source/index.ts";

/** Called only after required command receipt and consumption, or once a receipted act is left unconsumed because its records failed to save. Collector failure never erases act accounting. */
export async function publishAutomationStudioSourceCaptured(
  hook: ((event: AutomationStudioSourceCapturedEvent) => void | Promise<void>) | undefined,
  event: AutomationStudioSourceCapturedEvent | undefined,
  result: AutomationNodeExecutionResult
): Promise<AutomationNodeExecutionResult> {
  if (!hook || !event) return result;
  try {
    await hook(freezeAutomationStudioDatasetCaptureData(event));
    return result;
  } catch {
    const failure = result.failure ?? { category: "output_not_observed" as const, code: "source_capture.collection_failed", retryable: false, stage: "verification" as const };
    const failed = { ...result, status: "failed" as const, route: "failed", failure, outputs: provenance.merge(result.outputs, { sourceCaptureCollection: { status: "failed", code: "source_capture.collection_failed" } }) };
    if (!result.failure) failed.message = "The source capture could not be collected.";
    return failed;
  }
}
