import { parseAutomationStudioRecordSelection, serializeAutomationStudioRecordJson, type AutomationStudioDatasetCaptureReader, type AutomationStudioDatasetCaptureReceipt, type AutomationStudioDatasetCaptureRef, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationNodeExecutionResult } from "../../../../components/automation/index.ts";
import type { AutomationStudioDatasetCaptureDataValue } from "./data-value.ts";
import { freezeAutomationStudioDatasetCaptureData } from "./freeze.ts";
import { automationStudioDatasetCaptureData } from "./private-data.ts";
import { readAutomationStudioDatasetCaptureRecords } from "./read-records.ts";
import { AutomationStudioDatasetCaptureReadError } from "./read-error.ts";

/** Bind only canonical dispatcher fields, never a nested client claim, to durable complete private data. */
export async function bindAutomationStudioDatasetCaptureSource(input: {
  effect: { type: string; payload?: JsonValue };
  dispatched: AutomationNodeExecutionResult;
  reader?: AutomationStudioDatasetCaptureReader | undefined;
  signal?: AbortSignal | undefined;
}): Promise<{ result: AutomationNodeExecutionResult; data?: AutomationStudioDatasetCaptureDataValue; source?: AutomationStudioRecordSourceLineage }> {
  const payload = object(input.dispatched.outputs?.result);
  const declared = object(input.effect.payload);
  const required = object(declared?.metadata)?.datasetCaptureRequired === true;
  const ref = payload?.recordsCapture;
  if (ref === undefined && !required) return { result: input.dispatched };
  let receipts: readonly AutomationStudioDatasetCaptureReceipt[] = [];
  try {
    if (input.signal?.aborted) throw new Error("capture.cancelled");
    if (!payload || ref === undefined || !Array.isArray(payload.datasetCaptures)) throw new Error("capture.receipt_missing");
    let data = automationStudioDatasetCaptureData.of(payload);
    if (data && (serializeAutomationStudioRecordJson(data.recordsCapture, true) !== serializeAutomationStudioRecordJson(ref, true) || serializeAutomationStudioRecordJson(data.datasetCaptures, true) !== serializeAutomationStudioRecordJson(payload.datasetCaptures, true))) throw new Error("capture.receipt_invalid");
    if (!data) {
      if (!input.reader) throw new Error("capture.reader_unavailable");
      data = await readAutomationStudioDatasetCaptureRecords({ reader: input.reader, recordsCapture: ref as AutomationStudioDatasetCaptureRef, datasetCaptures: payload.datasetCaptures as AutomationStudioDatasetCaptureReceipt[], signal: input.signal });
    }
    receipts = data.datasetCaptures;
    if (receipts.some(receipt => receipt.state === "failed" || receipt.state === "legacy_unknown" || !receipt.digest)) throw new Error("capture.source_unavailable");
    const native = declared && Object.hasOwn(declared, "recordSelection") ? parseAutomationStudioRecordSelection(declared.recordSelection) : undefined;
    if (native && !native.ok) throw new Error("capture.selection_invalid");
    if (native?.ok && data.selection !== undefined && serializeAutomationStudioRecordJson(native.selection, true) !== serializeAutomationStudioRecordJson(data.selection, true)) throw new Error("capture.selection_conflict");
    if (native?.ok) data = freezeAutomationStudioDatasetCaptureData({ ...data, selection: native.selection });
    const source: AutomationStudioRecordSourceLineage = { recordsCapture: data.recordsCapture, datasetCaptures: data.datasetCaptures, sourceState: data.sourceState };
    if (data.selection !== undefined) source.selection = data.selection;
    const inherited = automationStudioDatasetCaptureData.inherit(payload, {} as { outputs?: JsonObject });
    const selected = inherited.outputs?.records;
    const records = Array.isArray(selected) ? selected : data.records;
    const resultPayload: JsonObject = { ...payload };
    Object.defineProperty(resultPayload, "records", { value: records, enumerable: false, configurable: true });
    automationStudioDatasetCaptureData.attach(resultPayload, data, { records }, automationStudioDatasetCaptureData.stageOf(payload) ?? "read");
    return { result: { ...input.dispatched, outputs: { ...input.dispatched.outputs, result: resultPayload, records } }, data, source };
  } catch (error) {
    if (error instanceof AutomationStudioDatasetCaptureReadError) receipts = error.datasetCaptures;
    const code = error instanceof Error && /^capture\.[a-z_]+$/u.test(error.message) ? error.message : "capture.read_failed";
    const outputs = { ...(input.dispatched.outputs ?? {}) };
    delete outputs.records;
    outputs.result = { datasetCaptures: receipts as unknown as JsonValue, sourceState: "failed" };
    return { result: { ...input.dispatched, status: "failed", route: "failed", outputs, message: "The source data could not be verified.", failure: { category: "output_not_observed", code, retryable: false, stage: "dispatch" } }, source: { datasetCaptures: receipts, sourceState: "failed" } };
  }
}

function object(value: JsonValue | undefined): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}
