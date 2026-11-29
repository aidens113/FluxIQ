import type { AutomationStudioDatasetCaptureScope } from "./scope.ts";
import { datasetCaptureIdentifier } from "./identifier.ts";

/** Canonical scope binding also prevents mutation of the supplied scope after open. */
export function datasetCaptureScopeKey(scope: AutomationStudioDatasetCaptureScope): string {
  if (!scope || typeof scope !== "object") throw new TypeError("capture.invalid_scope");
  return JSON.stringify([scope.sessionId, scope.runId, scope.nodeId, scope.attemptId].map((value, index) => value === undefined && index > 0 ? null : datasetCaptureIdentifier(value)));
}
