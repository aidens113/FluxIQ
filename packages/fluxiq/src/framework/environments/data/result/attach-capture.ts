import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioDatasetCaptureData, type AutomationStudioDatasetCaptureDataValue } from "../../../../engine/automation/records/source/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";

/**
 * Puts a read's capture on its answer privately, as Core's result path takes it
 * (`automationStudioDatasetCaptureData`): the receipts travel, the rows are
 * reached only through Core's own capability, and no log or model packet holds
 * them. The rows are `data`'s, as Core holds them, whether the client answered
 * with them or streamed them; a read the client calls incomplete says so. They
 * are also what the node hands on at its `rows` port.
 */
export function attachEnvironmentDataCapture<Answer extends object>(answer: Answer, capture: Omit<AutomationStudioDatasetCaptureDataValue, "records">, data: EnvironmentReadData): Answer & { outputs: JsonObject } {
  const sourceState = data.coverage?.complete === false ? "incomplete" : capture.sourceState;
  return automationStudioDatasetCaptureData.attach(answer, { ...capture, records: [...data.rows], sourceState }, { rows: [...data.rows] }, "read");
}
