import { selectAutomationStudioRecordRows } from "@fluxiq/contracts/records";
import type { ProcessingRecord } from "../../../../components/automation/data/processing/index.ts";
import type { ResultDataGraphSourceBinding } from "../../../../flows/executable/result-data-graph/index.ts";
import { automationStudioRecordSourceLineage, freezeAutomationStudioDatasetCaptureData } from "../../records/source/index.ts";
import type { ResultDataGraphSourceCapability, ResultDataGraphSourceSummary } from "../contracts/index.ts";
import { ResultDataGraphSourceError } from "./error.ts";
import { resultDataGraphSourceStore } from "./store.ts";

/** Deliberate selection happens per actual occurrence before concatenation, never on an already-selected alias. */
export function prepareResultDataGraphSource(token: ResultDataGraphSourceCapability, binding: ResultDataGraphSourceBinding, sourceId: string, runId: string, referenceNow: number): { records: readonly ProcessingRecord[]; summary: ResultDataGraphSourceSummary; identity: unknown } {
  const held = resultDataGraphSourceStore.read(token);
  if (!held || held.binding.stepKey !== binding.stepKey || held.binding.outputId !== binding.outputId) throw new ResultDataGraphSourceError("data_graph.source_binding_mismatch");
  const records: ProcessingRecord[] = [];
  const occurrences: ResultDataGraphSourceSummary["occurrences"][number][] = [];
  const identity = [];
  for (const occurrence of held.occurrences) {
    const { data } = occurrence;
    const source = automationStudioRecordSourceLineage.of(data);
    const needsAlias = data.selection !== undefined && Object.keys(data.selection).length > 0
      || occurrence.schema?.fields.some(field => field.handling === "exclude") === true;
    const position = Symbol("original record position");
    const selectable = needsAlias ? data.records.map((row, index) => {
      const values = { ...row };
      Object.defineProperty(values, position, { value: index, enumerable: true });
      return values;
    }) : data.records;
    let selected = data.records;
    if (needsAlias) {
      try { selected = selectAutomationStudioRecordRows({ rows: selectable, schema: occurrence.schema!, selection: data.selection ?? {}, now: referenceNow }).rows; }
      catch { throw new ResultDataGraphSourceError("data_graph.source_selection_invalid", source); }
    }
    for (const [index, row] of selected.entries()) {
      const originalIndex: unknown = selected === data.records ? index : Reflect.get(row, position);
      if (typeof originalIndex !== "number") throw new ResultDataGraphSourceError("data_graph.selection_lineage_unavailable", source);
      const values = selected === data.records ? row : { ...row };
      if (selected !== data.records) Reflect.deleteProperty(values, position);
      records.push({ data: values, lineage: [{ pointer: "", runId, stepId: sourceId, source: { kind: "read", readId: occurrence.occurrenceId } }, { pointer: "", runId, stepId: sourceId, source: { kind: "derived", from: ["/" + originalIndex] } }] });
    }
    occurrences.push({ occurrenceId: occurrence.occurrenceId, originalRecordCount: data.records.length, selectedRecordCount: selected.length, source });
    identity.push({ occurrenceId: occurrence.occurrenceId, source, schema: occurrence.schema ?? null });
  }
  const summary: ResultDataGraphSourceSummary = { binding: { ...binding }, occurrenceCount: occurrences.length, originalRecordCount: occurrences.reduce((sum, item) => sum + item.originalRecordCount, 0), selectedRecordCount: records.length, source: automationStudioRecordSourceLineage.merge(occurrences.map(item => item.source)), occurrences };
  return { records: freezeAutomationStudioDatasetCaptureData(records), summary: freezeAutomationStudioDatasetCaptureData(summary), identity };
}
