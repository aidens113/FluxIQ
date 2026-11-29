import { parseAutomationStudioRecordSelection, serializeAutomationStudioRecordJson, type AutomationStudioDatasetCaptureReceipt, type AutomationStudioDatasetCaptureRef, type AutomationStudioRecordSourceLineage as Lineage } from "@fluxiq/contracts/records";
import type { AutomationStudioDatasetCaptureDataValue } from "./data-value.ts";
import { freezeAutomationStudioDatasetCaptureData } from "./freeze.ts";

const states = ["complete", "legacy_unknown", "incomplete", "failed"] as const;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const shape = (value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> => object(value) && required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => typeof key === "string" && (required.includes(key) || optional.includes(key))) && Object.values(Object.getOwnPropertyDescriptors(value)).every(entry => "value" in entry);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const texts = (value: unknown): value is string[] => Array.isArray(value) && Array.from(value.keys()).every(index => Object.hasOwn(value, index) && text(value[index]));

function ref(value: unknown): value is AutomationStudioDatasetCaptureRef {
  return shape(value, ["version", "captureId", "datasetId"]) && value.version === 1 && text(value.captureId) && text(value.datasetId);
}

function receipt(value: unknown): value is AutomationStudioDatasetCaptureReceipt {
  return shape(value, ["version", "captureId", "datasetId", "state", "recordCount", "byteCount", "chunkCount", "exclusions", "issues"], ["digest"])
    && value.version === 1 && text(value.captureId) && text(value.datasetId) && states.includes(value.state as typeof states[number])
    && [value.recordCount, value.byteCount, value.chunkCount].every(count) && texts(value.issues)
    && shape(value.exclusions, ["count", "reasons"]) && count(value.exclusions.count) && texts(value.exclusions.reasons)
    && (value.digest === undefined ? value.state === "failed" || value.state === "legacy_unknown" : typeof value.digest === "string" && /^[a-f0-9]{64}$/u.test(value.digest));
}

function read(value: unknown): Lineage | undefined {
  try {
    if (!shape(value, ["datasetCaptures", "sourceState"], ["recordsCapture", "selection"]) || !Array.isArray(value.datasetCaptures) || !value.datasetCaptures.every(receipt) || !states.includes(value.sourceState as typeof states[number])) return undefined;
    const ids = new Set(value.datasetCaptures.map(entry => entry.captureId));
    if (ids.size !== value.datasetCaptures.length) return undefined;
    const capture = value.recordsCapture;
    if (capture !== undefined && (!ref(capture) || !value.datasetCaptures.some(entry => entry.captureId === capture.captureId && entry.datasetId === capture.datasetId))) return undefined;
    const parsed = value.selection === undefined ? undefined : parseAutomationStudioRecordSelection(value.selection);
    if (parsed && !parsed.ok) return undefined;
    let state = value.sourceState as Lineage["sourceState"];
    for (const entry of value.datasetCaptures) if (states.indexOf(entry.state) > states.indexOf(state)) state = entry.state;
    if (!value.datasetCaptures.length && state === "complete") state = "legacy_unknown";
    const result: Lineage = { datasetCaptures: value.datasetCaptures.map(entry => ({ ...entry, exclusions: { count: entry.exclusions.count, reasons: [...entry.exclusions.reasons] }, issues: [...entry.issues] })), sourceState: state };
    if (capture !== undefined) result.recordsCapture = { ...capture as AutomationStudioDatasetCaptureRef };
    if (parsed?.ok) result.selection = parsed.selection;
    return freezeAutomationStudioDatasetCaptureData(result);
  } catch { throw new Error("capture.lineage_unreadable"); }
}

/** Metadata validation never grants read authority. Only an authorized reader or sealed data does that. */
export const automationStudioRecordSourceLineage = {
  read,
  of(data: AutomationStudioDatasetCaptureDataValue): Lineage {
    const result: Lineage = { recordsCapture: data.recordsCapture, datasetCaptures: data.datasetCaptures, sourceState: data.sourceState };
    if (data.selection !== undefined) result.selection = data.selection;
    return read(result)!;
  },
  merge(values: readonly (Lineage | undefined)[]): Lineage {
    const captures = new Map<string, AutomationStudioDatasetCaptureReceipt>();
    const refs = new Map<string, AutomationStudioDatasetCaptureRef>();
    let state: Lineage["sourceState"] = values.length ? "complete" : "legacy_unknown";
    for (const value of values) {
      const source = value === undefined ? { datasetCaptures: [], sourceState: "legacy_unknown" as const } : read(value);
      if (!source) throw new Error("capture.lineage_invalid");
      if (states.indexOf(source.sourceState) > states.indexOf(state)) state = source.sourceState;
      for (const entry of source.datasetCaptures) {
        const prior = captures.get(entry.captureId);
        if (prior && serializeAutomationStudioRecordJson(prior, true) !== serializeAutomationStudioRecordJson(entry, true)) throw new Error("capture.lineage_conflict");
        captures.set(entry.captureId, entry);
      }
      if (source.recordsCapture) refs.set(serializeAutomationStudioRecordJson(source.recordsCapture, true), source.recordsCapture);
    }
    const result: Lineage = { datasetCaptures: [...captures.values()], sourceState: state };
    if (refs.size === 1) result.recordsCapture = refs.values().next().value!;
    if (values.length === 1 && values[0]?.selection) result.selection = values[0].selection;
    return freezeAutomationStudioDatasetCaptureData(result);
  }
};
