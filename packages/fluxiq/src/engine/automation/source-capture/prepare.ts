import { parseAutomationStudioRecordOutput, parseAutomationStudioRecordsPath, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { JsonValue } from "../../../core/index.ts";
import type { AutomationNodeExecutionResult, AutomationNodePort } from "../../../components/automation/index.ts";
import { automationStudioDatasetCaptureData, automationStudioDatasetCaptureProvenance as provenance, freezeAutomationStudioDatasetCaptureData } from "../records/source/index.ts";
import type { AutomationStudioSourceCapturedEvent } from "./event.ts";
import type { AutomationStudioSourceCapturedOutputBinding } from "./output-binding.ts";

/** Metadata and a sealed carrier only: no raw dispatch payload is exposed to the collector. */
export function prepareAutomationStudioSourceCaptured(input: {
  occurrenceId: string; invocationId: string | undefined;
  nodeId: string; attemptId: string; callFlowAttemptPath: readonly string[]; effectOrdinal: number;
  effect: { type: string; payload?: JsonValue }; bound: AutomationNodeExecutionResult; result: AutomationNodeExecutionResult;
  source: AutomationStudioRecordSourceLineage | undefined; declaredOutputs: readonly AutomationNodePort[] | undefined;
  mappedOutputs: Readonly<Record<string, JsonValue>>;
}): AutomationStudioSourceCapturedEvent | undefined {
  if (!input.source) return undefined;
  const payload = input.bound.outputs?.result;
  const read = automationStudioDatasetCaptureData.inherit(payload, {});
  // inherit normally reconstructs executable outputs; the event carrier deliberately exposes none of them.
  Reflect.deleteProperty(read, "outputs");
  const data = automationStudioDatasetCaptureData.of(read);
  const outputs = input.result.outputs ?? {};
  const mapped = input.mappedOutputs;
  const declared = input.effect.payload && typeof input.effect.payload === "object" && !Array.isArray(input.effect.payload) ? input.effect.payload.recordOutput : undefined;
  const parsed = declared === undefined ? undefined : parseAutomationStudioRecordOutput(declared);
  const roots = [["records"]];
  const declaredRoot = parsed?.ok ? parseAutomationStudioRecordsPath(parsed.output.recordsPath) : null;
  if (declaredRoot) roots.push(declaredRoot);
  const bindings: AutomationStudioSourceCapturedOutputBinding[] = [];
  for (const port of input.declaredOutputs ?? []) {
    if (port.role !== "data") continue;
    const origin = provenance.at(Object.hasOwn(mapped, port.id) ? mapped : outputs, port.id);
    let pointer: string | undefined;
    if (data && origin && "$source" in origin && origin.$source.recordsCapture.captureId === data.recordsCapture.captureId && origin.$source.recordsCapture.datasetId === data.recordsCapture.datasetId) {
      const path = parseAutomationStudioRecordsPath(port.resultPath);
      const root = path && roots.find(candidate => candidate.every((key, index) => path[index] === key));
      if (path && root) pointer = "/records" + path.slice(root.length).map(key => "/" + key.replace(/~/gu, "~0").replace(/\//gu, "~1")).join("");
      else if (provenance.pointer(origin) === "/records") pointer = "/records";
    }
    const binding: AutomationStudioSourceCapturedOutputBinding = { outputId: port.id, state: pointer === undefined ? "unavailable" : "bound" };
    if (port.resultPath !== undefined) binding.resultPath = port.resultPath;
    if (pointer !== undefined) binding.sourcePath = pointer;
    bindings.push(binding);
  }
  const frame: { invocationId?: string } = {};
  if (input.invocationId !== undefined) frame.invocationId = input.invocationId;
  const event: AutomationStudioSourceCapturedEvent = { occurrenceId: input.occurrenceId, ...frame, nodeId: input.nodeId, attemptId: input.attemptId, callFlowAttemptPath: [...input.callFlowAttemptPath], effectOrdinal: input.effectOrdinal, status: input.result.status === "success" ? "succeeded" : "failed", source: input.source, read, outputs: bindings };
  if (parsed?.ok) return freezeAutomationStudioDatasetCaptureData({ ...event, schema: parsed.output.schema });
  return freezeAutomationStudioDatasetCaptureData(event);
}
