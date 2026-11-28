import { serializeAutomationStudioRecordJson } from "@fluxiq/contracts/records";
import { automationStudioDatasetCaptureStage as stage } from "./stage.ts";

/** Iterative JSON copy for retained evidence; only existing opaque presentation authority is inherited. */
export function copyAutomationStudioRecordEvidenceJson<T>(value: T): T {
  const copied = JSON.parse(serializeAutomationStudioRecordJson(value)) as T;
  const pending: Array<[unknown, unknown]> = [[value, copied]];
  while (pending.length) {
    const [from, to] = pending.pop()!;
    if (!from || !to || typeof from !== "object" || typeof to !== "object") continue;
    const presentation = stage.of(from);
    if (presentation) stage.attach(to, presentation);
    for (const key of Object.keys(to)) {
      const original: unknown = Object.getOwnPropertyDescriptor(from, key)?.value;
      const item: unknown = Object.getOwnPropertyDescriptor(to, key)?.value;
      if (item && typeof item === "object") pending.push([original, item]);
    }
  }
  return copied;
}
