import type { AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef } from "@fluxiq/contracts/records";
import { automationStudioDatasetCaptureData, readAutomationStudioDatasetCaptureRecords } from "../../../../../engine/automation/records/source/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";

/** The backend's published canonical reference can be restored; preview evidence never supplies rows. */
export async function automationStudioAnswerFirstReadSourceData(answer: AutomationStudioLlmEvidenceToolExecutionResult, reader?: AutomationStudioDatasetCaptureReader, signal?: AbortSignal) {
  if (answer.failure !== undefined) return undefined;
  const held = automationStudioDatasetCaptureData.of(answer);
  if (held) return held;
  const outputs = answer.outputs;
  if (outputs?.recordsCapture === undefined) return undefined;
  if (!reader || !Array.isArray(outputs.datasetCaptures)) throw new Error("capture.reader_unavailable");
  const data = await readAutomationStudioDatasetCaptureRecords({ reader, recordsCapture: outputs.recordsCapture as AutomationStudioDatasetCaptureRef, datasetCaptures: outputs.datasetCaptures as AutomationStudioDatasetCaptureReceipt[], signal });
  automationStudioDatasetCaptureData.attach(answer, data, {}, "read");
  return data;
}
