import { copyAutomationStudioRecordJson } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { resultGraphNodeContext } from "../../../../components/automation/data/result-graph/index.ts";
import type { ProcessingRecord } from "../../../../components/automation/data/processing/index.ts";
import type { AutomationStudioGraphExecutionTrace, AutomationStudioGraphExecutionOptions } from "../../contracts.ts";
import { runAutomationStudioGraph } from "../../graph-run.ts";
import { automationStudioRecordSourceLineage, freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";
import type { ResultDataGraphRunInput, ResultDataGraphRunResult, ResultDataGraphSourceSummary, ResultDataGraphSourceCapability, ResultDataGraphDataValue } from "../contracts/index.ts";
import { validateResultDataGraphV1, resultDataGraphExecutionPolicy } from "../admission/index.ts";
import { prepareResultDataGraphSource, ResultDataGraphSourceError, resultDataGraphSourceStore } from "../source/index.ts";
import { resultDataGraphOutputData } from "../private-data/index.ts";
import { resultDataGraphDigest } from "./digest.ts";
import { resultDataGraphHash } from "./hash.ts";

/** Source loading precedes a restricted canonical run; publication and inspection remain outside it. */
export async function runAutomationStudioResultDataGraph(input: ResultDataGraphRunInput): Promise<ResultDataGraphRunResult> {
  const sources: Record<string, ResultDataGraphSourceSummary> = Object.create(null) as Record<string, ResultDataGraphSourceSummary>;
  const allowed = ["value", "revision", "runId", "resolveSource", "inputs", "referenceNow", "signal", "maxSteps"];
  let validInput = false;
  try {
    if (input && typeof input === "object") {
      const descriptors = Object.getOwnPropertyDescriptors(input);
      if (Reflect.ownKeys(input).every(key => typeof key === "string" && allowed.includes(key)) && Object.values(descriptors).every(entry => "value" in entry)) {
        const snapshot = Object.create(null) as ResultDataGraphRunInput;
        for (const [key, descriptor] of Object.entries(descriptors)) Object.defineProperty(snapshot, key, { value: descriptor.value, enumerable: true });
        input = snapshot;
        validInput = typeof input.resolveSource === "function";
      }
    }
  } catch { validInput = false; }
  if (!validInput) {
    return { status: "failed", revision: 0, sources, issues: [{ code: "data_graph.invalid_run_input", path: [] }] };
  }
  let graphDigest: string | undefined, sourceSnapshotId: string | undefined, trace: AutomationStudioGraphExecutionTrace | undefined;
  const failure = (code: string, source?: ResultDataGraphRunResult["source"]): ResultDataGraphRunResult => {
    const result: ResultDataGraphRunResult = { status: input.signal?.aborted ? "cancelled" : "failed", revision: input.revision, sources, issues: [{ code, path: [] }] };
    if (graphDigest) result.graphDigest = graphDigest;
    if (sourceSnapshotId) result.sourceSnapshotId = sourceSnapshotId;
    if (trace) result.trace = trace;
    const known = [...Object.values(sources).map(entry => entry.source)];
    if (source) known.push(source);
    if (known.length) result.source = automationStudioRecordSourceLineage.merge(known);
    return result;
  };
  const parsed = validateResultDataGraphV1(input.value);
  if (!parsed.ok) return { status: "failed", revision: input.revision, sources, issues: parsed.issues };
  const value = parsed.value;
  graphDigest = resultDataGraphDigest(value);
  if (!Number.isSafeInteger(input.revision) || input.revision < 1 || typeof input.runId !== "string" || !input.runId.trim()
    || input.referenceNow !== undefined && (!Number.isSafeInteger(input.referenceNow) || input.referenceNow < 0)
    || input.maxSteps !== undefined && (!Number.isSafeInteger(input.maxSteps) || input.maxSteps < 1)) return failure("data_graph.invalid_run_input");
  let copied: ReturnType<typeof copyAutomationStudioRecordJson>;
  try { copied = copyAutomationStudioRecordJson(input.inputs ?? {}); }
  catch { return failure("data_graph.invalid_inputs"); }
  if (!copied || typeof copied !== "object" || Array.isArray(copied)) return failure("data_graph.invalid_inputs");
  const callerInputs = freezeAutomationStudioDatasetCaptureData(copied as JsonObject);
  const referenceNow = input.referenceNow ?? 0;
  const records: Record<string, readonly ProcessingRecord[]> = Object.create(null) as Record<string, readonly ProcessingRecord[]>;
  const capabilities: ResultDataGraphSourceCapability[] = [];
  const identities = [];
  try {
    for (const sourceId of Object.keys(value.sources).sort()) {
      if (input.signal?.aborted) return failure("data_graph.cancelled");
      const context: { sourceId: string; signal?: AbortSignal } = { sourceId };
      if (input.signal) context.signal = input.signal;
      const capability = await input.resolveSource(value.sources[sourceId]!, context);
      if (input.signal?.aborted) {
        const held = resultDataGraphSourceStore.read(capability);
        const binding = value.sources[sourceId]!;
        const source = held && held.binding.stepKey === binding.stepKey && held.binding.outputId === binding.outputId
          ? automationStudioRecordSourceLineage.merge(held.occurrences.map(entry => automationStudioRecordSourceLineage.of(entry.data))) : undefined;
        return failure("data_graph.cancelled", source);
      }
      const prepared = prepareResultDataGraphSource(capability, value.sources[sourceId]!, sourceId, input.runId, referenceNow);
      capabilities.push(capability);
      sources[sourceId] = prepared.summary;
      records[sourceId] = prepared.records;
      identities.push({ sourceId, binding: value.sources[sourceId], occurrences: prepared.identity });
    }
    sourceSnapshotId = resultDataGraphHash({ sources: identities, inputs: callerInputs, referenceNow });
    const resultGraph = resultGraphNodeContext.create({ sources: Object.freeze(records), inputs: callerInputs, runId: input.runId });
    const options: AutomationStudioGraphExecutionOptions = { resultGraph, nodeExecutionPolicy: resultDataGraphExecutionPolicy(value, { runId: input.runId, graphDigest, sourceSnapshotId }), now: () => referenceNow, referenceNow, maxSteps: input.maxSteps ?? Math.max(1, value.graph.nodes.length), retryPolicy: { maxAttempts: 1, backoffMs: [] }, allowLlmDiagnosis: false };
    if (input.signal) options.signal = input.signal;
    let actual: JsonValue | undefined;
    let reached = false;
    trace = await runAutomationStudioGraph(value.graph, options, executed => {
      const attempt = executed.attempts.find(entry => entry.nodeId === value.output.nodeId && entry.status === "succeeded");
      if (attempt && Object.hasOwn(attempt.outputs, value.output.portId)) {
        reached = true;
        actual = attempt.outputs[value.output.portId];
      }
    });
    if (trace.status !== "succeeded" || trace.attempts.some(attempt => attempt.status === "failed")) return failure(input.signal?.aborted ? "data_graph.cancelled" : "data_graph.execution_failed");
    if (!reached || actual === undefined) return failure("data_graph.output_unreached");
    const source = automationStudioRecordSourceLineage.merge(Object.values(sources).map(entry => entry.source));
    const output: ResultDataGraphDataValue["output"] = value.output.portId === "records"
      ? { kind: "records", records: actual as unknown as ProcessingRecord[] } : { kind: "value", value: actual };
    const result: ResultDataGraphRunResult = { status: "succeeded", revision: input.revision, graphDigest, sourceSnapshotId, sources, source, trace, output: { ...value.output, kind: output.kind }, issues: [] };
    if (output.kind === "records") result.output.recordCount = output.records.length;
    Object.freeze(sources);
    return resultDataGraphOutputData.issue(result, { output, sources: capabilities, source });
  } catch (error) {
    const code = error instanceof Error && /^data_graph\.[a-z_]+$/u.test(error.message) ? error.message : "data_graph.source_resolution_failed";
    return failure(code, error instanceof ResultDataGraphSourceError ? error.source : undefined);
  }
}
