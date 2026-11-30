import { copyAutomationStudioRecordJson, parseAutomationStudioRecordSchema } from "@fluxiq/contracts/records";
import type { ResultDataGraphSourceBinding } from "../../../../flows/executable/result-data-graph/index.ts";
import { automationStudioDatasetCaptureData, automationStudioRecordSourceLineage, freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";
import type { ResultDataGraphReadOccurrence, ResultDataGraphSourceCapability } from "../contracts/index.ts";
import { ResultDataGraphSourceError } from "./error.ts";
import { resultDataGraphSourceStore } from "./store.ts";

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const fields = (value: unknown, required: readonly string[], optional: readonly string[] = []): boolean => !!value && typeof value === "object" && !Array.isArray(value)
  && required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => typeof key === "string" && (required.includes(key) || optional.includes(key)))
  && Object.values(Object.getOwnPropertyDescriptors(value)).every(entry => "value" in entry);

/** The trusted resolver must supply EVERY intended actual occurrence, in execution order, even when there is one. */
export function createResultDataGraphSource(input: { binding: ResultDataGraphSourceBinding; occurrences: readonly ResultDataGraphReadOccurrence[] }): ResultDataGraphSourceCapability {
  if (!fields(input, ["binding", "occurrences"]) || !fields(input.binding, ["stepKey", "outputId"]) || !text(input.binding.stepKey) || !text(input.binding.outputId)
    || !Array.isArray(input.occurrences) || !input.occurrences.length) throw new ResultDataGraphSourceError("data_graph.source_occurrences_required");
  const ids = new Set<string>();
  const occurrences = [];
  for (let index = 0; index < input.occurrences.length; index += 1) {
    const occurrence = Object.getOwnPropertyDescriptor(input.occurrences, String(index))?.value as ResultDataGraphReadOccurrence | undefined;
    if (!fields(occurrence, ["occurrenceId", "read"], ["schema"]) || !occurrence || !text(occurrence.occurrenceId)) throw new ResultDataGraphSourceError("data_graph.source_occurrence_invalid");
    if (ids.has(occurrence.occurrenceId)) throw new ResultDataGraphSourceError("data_graph.source_occurrence_duplicate");
    ids.add(occurrence.occurrenceId);
    const data = automationStudioDatasetCaptureData.of(occurrence.read);
    if (!data) throw new ResultDataGraphSourceError("data_graph.source_unverified");
    const source = automationStudioRecordSourceLineage.of(data);
    if (source.sourceState === "failed" || source.sourceState === "legacy_unknown" || !source.datasetCaptures.length
      || source.datasetCaptures.some(receipt => !receipt.digest || receipt.state === "failed" || receipt.state === "legacy_unknown")) throw new ResultDataGraphSourceError("data_graph.source_unavailable", source);
    const receipt = source.datasetCaptures.find(entry => entry.captureId === data.recordsCapture.captureId);
    if (!receipt || receipt.recordCount !== data.records.length) throw new ResultDataGraphSourceError("data_graph.source_count_invalid", source);
    const held: { occurrenceId: string; data: typeof data; schema?: NonNullable<ResultDataGraphReadOccurrence["schema"]> } = { occurrenceId: occurrence.occurrenceId, data };
    if (occurrence.schema !== undefined) {
      const parsed = parseAutomationStudioRecordSchema(copyAutomationStudioRecordJson(occurrence.schema));
      if (!parsed.ok) throw new ResultDataGraphSourceError("data_graph.source_schema_invalid", source);
      held.schema = freezeAutomationStudioDatasetCaptureData(parsed.schema);
    }
    if (data.selection && Object.keys(data.selection).length && !held.schema) throw new ResultDataGraphSourceError("data_graph.selection_schema_required", source);
    occurrences.push(Object.freeze(held));
  }
  return resultDataGraphSourceStore.issue(Object.freeze({ binding: Object.freeze({ ...input.binding }), occurrences: Object.freeze(occurrences) }));
}
