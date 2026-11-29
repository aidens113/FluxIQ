import { datasetCaptureInventoryRequest } from "../../../../../framework/automation-service/service/datasets/capture-readback/index.ts";

/** Discard exactly generic cookie transport metadata; no credential authorizes source scope. */
export function captureInventoryApiPayload(value: unknown): ReturnType<typeof datasetCaptureInventoryRequest> {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return datasetCaptureInventoryRequest(value);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    delete descriptors.authSessionId;
    return datasetCaptureInventoryRequest(Object.defineProperties(Object.create(null), descriptors));
  } catch { throw new Error("capture.invalid_inventory_request"); }
}
