import { datasetCaptureReadbackRequest } from "../../../../../framework/automation-service/service/datasets/capture-readback/index.ts";

/** The generic cookie route adds authSessionId. It is not capture authority and never reaches storage. */
export function captureReadbackApiPayload(value: unknown): ReturnType<typeof datasetCaptureReadbackRequest> {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return datasetCaptureReadbackRequest(value);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    delete descriptors.authSessionId;
    return datasetCaptureReadbackRequest(Object.defineProperties(Object.create(null), descriptors));
  } catch { throw new Error("capture.invalid_readback_request"); }
}
