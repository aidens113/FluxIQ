import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { parseAutomationStudioRecordSelection } from "@fluxiq/contracts/records";
import type { AutomationStudioDatasetCaptureDataValue } from "./data-value.ts";
import { freezeAutomationStudioDatasetCaptureData } from "./freeze.ts";
import { automationStudioDatasetCaptureStage as stage } from "./stage.ts";

const KEY = Symbol("dataset capture data");
const held = new WeakMap<object, { data: AutomationStudioDatasetCaptureDataValue; values: Readonly<Record<string, JsonValue>> }>();

function tokenOf(value: unknown): object | undefined {
  if (!value || typeof value !== "object") return undefined;
  const token: unknown = Object.getOwnPropertyDescriptor(value, KEY)?.value;
  return token && typeof token === "object" && held.has(token) ? token : undefined;
}

function apply<T extends object>(target: T, token: object): T {
  const source = held.get(token)!;
  const given: unknown = Object.getOwnPropertyDescriptor(target, "outputs")?.value;
  const outputs: JsonObject = { ...(given && typeof given === "object" && !Array.isArray(given) ? given : {}), recordsCapture: source.data.recordsCapture, datasetCaptures: source.data.datasetCaptures, sourceState: source.data.sourceState } as JsonObject;
  for (const [key, value] of Object.entries({ records: source.data.records, ...source.values })) {
    Object.defineProperty(outputs, key, { value, enumerable: false, configurable: true });
  }
  Object.defineProperty(target, "outputs", { value: outputs, enumerable: true, configurable: true, writable: true });
  // Object spread carries only this opaque capability. JSON and ordinary logs see no full rows or values.
  Object.defineProperty(target, KEY, { value: token, enumerable: true, configurable: true });
  return target;
}

/** Private full-data capability survives ordinary result wrappers without becoming enumerable JSON. */
export const automationStudioDatasetCaptureData = {
  attach<T extends object>(target: T, data: AutomationStudioDatasetCaptureDataValue, values: Readonly<Record<string, JsonValue>> = {}, presentation?: "read" | "processed"): T & { outputs: JsonObject } {
    const token = Object.freeze({});
    const snapshot: AutomationStudioDatasetCaptureDataValue = { ...data, recordsCapture: { ...data.recordsCapture }, datasetCaptures: [...data.datasetCaptures], sourceState: data.sourceState === "incomplete" || data.datasetCaptures.some((receipt) => receipt.state !== "complete") ? "incomplete" : "complete" };
    if (data.selection !== undefined) {
      const parsed = parseAutomationStudioRecordSelection(data.selection);
      if (!parsed.ok) throw new Error("record_selection.invalid");
      snapshot.selection = parsed.selection;
    }
    held.set(token, { data: freezeAutomationStudioDatasetCaptureData(snapshot), values: Object.freeze({ ...values }) });
    return stage.attach(apply(target, token), presentation) as T & { outputs: JsonObject };
  },
  of(value: unknown): AutomationStudioDatasetCaptureDataValue | undefined {
    const token = tokenOf(value);
    return token === undefined ? undefined : held.get(token)?.data;
  },
  inherit<T extends object>(from: unknown, to: T): T {
    const token = tokenOf(from);
    return stage.inherit(from, token === undefined ? to : apply(to, token));
  },
  stage: stage.attach,
  stageOf: stage.of
};
