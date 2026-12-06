// Source reads are reference/count metadata for the model; trusted processed output is screened separately.
// Presentation never selects the private records computation consumes.
//
// **What comes out is JSON (t974, F22).** The bundle is held in memory, where a read's `leftOut.found` keeps `undefined`
// for each condition the read said nothing of, aligned with `where` (`../flow-less/read-left-out.ts`). An object member
// that is `undefined` was always left out, but an array item was kept, and the provider's pre-send check refuses any
// request whose context is not JSON (`llm.provider_request_context_unbounded`, `../../llm/provider-task/preflight.ts`)
// before anything is sent. Live runs run-mwouzg29-ebb0f27d, run-mwov5v61-01468cd3 and run-mwow1z18-81707c66 had every
// completion refused "not judged" that way, with no judge call: the store wrote the same items as `null`, so no record
// showed them. So an `undefined` item is `null`, as JSON says it and the store keeps it, which leaves `found` aligned with
// `where`; a value JSON has no form for (a function, a symbol, a bigint) is withheld.
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { screenAutomationStudioLlmEvidence } from "../../llm/index.ts";
import type { AutomationStudioResultEvidenceBundle } from "./types.ts";
import { automationStudioDatasetCaptureData } from "../../../engine/automation/records/source/index.ts";

export function automationStudioResultEvidenceScreen(bundle: AutomationStudioResultEvidenceBundle | Readonly<Record<string, unknown>>, deniedKeys: readonly string[]): { value: JsonObject; withheld: boolean } {
  let withheld = false;
  let value: JsonValue = null;
  const active = new WeakSet<object>();
  type Task = { raw: unknown; put: (value: JsonValue) => void; safe?: boolean | undefined } | { leave: object };
  const tasks: Task[] = [{ raw: bundle, put: result => { value = result; } }];
  while (tasks.length) {
    const task = tasks.pop()!;
    if ("leave" in task) {
      active.delete(task.leave);
      continue;
    }
    const { raw, put } = task;
    if (raw === undefined) {
      put(null);
      continue;
    }
    if (typeof raw === "function" || typeof raw === "symbol" || typeof raw === "bigint") {
      withheld = true;
      put("(withheld)");
      continue;
    }
    if (raw !== null && typeof raw === "object") {
      if (active.has(raw)) {
        withheld = true;
        put("(withheld)");
        continue;
      }
      active.add(raw);
      tasks.push({ leave: raw });
      if (Array.isArray(raw)) {
        const length = task.safe ? Object.getOwnPropertyDescriptor(raw, "length")?.value : raw.length;
        if (!Number.isSafeInteger(length) || length < 0) {
          withheld = true;
          put("(withheld)");
          continue;
        }
        const array: JsonValue[] = new Array(length);
        put(array);
        for (let index = length - 1; index >= 0; index -= 1) {
          const descriptor = task.safe ? Object.getOwnPropertyDescriptor(raw, index) : undefined;
          if (task.safe && descriptor && !("value" in descriptor)) withheld = true;
          tasks.push({ raw: task.safe ? descriptor?.value : raw[index], safe: task.safe, put: item => { array[index] = item; } });
        }
      } else {
        const record: JsonObject = {};
        put(record);
        const page = raw as Record<string, unknown>;
        const sourceDescriptor = Object.getOwnPropertyDescriptor(page, "sourceCapture");
        const source = sourceDescriptor?.value;
        const captures = source && typeof source === "object" ? Object.getOwnPropertyDescriptor(source, "datasetCaptures")?.value : undefined;
        const reference = source && typeof source === "object" ? Object.getOwnPropertyDescriptor(source, "recordsCapture")?.value : undefined;
        const sourceBacked = !!sourceDescriptor && (!("value" in sourceDescriptor) || reference !== undefined || Array.isArray(captures) && Object.getOwnPropertyDescriptor(captures, "length")?.value > 0);
        const rowsDescriptor = sourceBacked ? Object.getOwnPropertyDescriptor(page, "rows") : undefined;
        let fields: Array<[string, unknown]>;
        const safe = task.safe || sourceBacked;
        if (safe) {
          fields = Object.entries(Object.getOwnPropertyDescriptors(page)).filter(([, descriptor]) => descriptor.enumerable).map(([key, descriptor]) => {
            if (!("value" in descriptor)) {
              withheld = true;
              return [key, "(withheld)"];
            }
            return [key, descriptor.value];
          });
        } else fields = Object.entries(page);
        if (sourceBacked && (automationStudioDatasetCaptureData.stageOf(page) !== "processed" || rowsDescriptor && !("value" in rowsDescriptor))) {
          const existingStage: unknown = Object.getOwnPropertyDescriptor(page, "sourceStage")?.value;
          const existingPreview: unknown = Object.getOwnPropertyDescriptor(page, "sourcePreview")?.value;
          const rows: unknown = rowsDescriptor?.value;
          const length: unknown = Array.isArray(rows) ? Object.getOwnPropertyDescriptor(rows, "length")?.value : undefined;
          const alreadyScreenedRead = length === 0
            && existingStage === "read"
            && existingPreview !== null
            && typeof existingPreview === "object"
            && Object.getOwnPropertyDescriptor(existingPreview, "requiresInspection")?.value === true;
          const stage = automationStudioDatasetCaptureData.stageOf(page) === "read" || alreadyScreenedRead ? "read" : "unknown";
          const kept: unknown = Object.getOwnPropertyDescriptor(page, "kept")?.value;
          const count = typeof length === "number" && Number.isSafeInteger(length) && length > 0 ? length
            : typeof kept === "number" && Number.isSafeInteger(kept) && kept >= 0 ? kept
              : typeof length === "number" && Number.isSafeInteger(length) ? length : null;
          fields = fields.filter(([key]) => key !== "rows" && key !== "sourceStage" && key !== "sourcePreview");
          fields.push(["rows", []], ["sourceStage", stage], ["sourcePreview", { totalCount: count, shownCount: 0, omittedCount: count, requiresInspection: true, stage }]);
          if (count !== 0) withheld = true;
        }
        for (const [key, item] of fields.reverse()) {
          if (item === undefined) continue;
          const named = screenAutomationStudioLlmEvidence({ [key]: null }, deniedKeys);
          if (named.deniedKey || named.secretShaped) {
            withheld = true;
            Object.defineProperty(record, "withheld", { value: "(withheld)", enumerable: true, configurable: true });
          }
          else tasks.push({ raw: item, safe, put: result => { Object.defineProperty(record, key, { value: result, enumerable: true, configurable: true }); } });
        }
      }
      continue;
    }
    const screened = screenAutomationStudioLlmEvidence(raw, deniedKeys);
    if (screened.deniedKey || screened.secretShaped || (typeof raw === "number" && !Number.isFinite(raw))) {
      withheld = true;
      put("(withheld)");
    } else put(raw as JsonValue);
  }
  return { value: value as unknown as JsonObject, withheld };
}
