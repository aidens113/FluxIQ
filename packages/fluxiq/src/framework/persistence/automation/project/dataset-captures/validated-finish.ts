import type { AutomationStudioDatasetCaptureFinish } from "@fluxiq/contracts/records";
import { datasetCaptureIdentifier } from "./identifier.ts";
import { datasetCaptureInteger } from "./integer.ts";
import { datasetCaptureIssue } from "./issue.ts";

/** Copy bounded metadata independently of the arbitrary-sized source stream. */
export function validatedDatasetCaptureFinish(input: AutomationStudioDatasetCaptureFinish): AutomationStudioDatasetCaptureFinish {
  const captureId = datasetCaptureIdentifier(input?.captureId);
  const recordCount = datasetCaptureInteger(input.recordCount);
  const byteCount = datasetCaptureInteger(input.byteCount);
  const chunkCount = datasetCaptureInteger(input.chunkCount);
  if (typeof input.digest !== "string" || !/^[a-f0-9]{64}$/u.test(input.digest)) throw new TypeError("capture.invalid_digest");
  if (input.state !== "complete" && input.state !== "incomplete") throw new TypeError("capture.invalid_state");
  if (!input.exclusions || !Array.isArray(input.exclusions.reasons) || !Array.isArray(input.issues)) throw new TypeError("capture.invalid_diagnostics");
  const exclusions = { count: datasetCaptureInteger(input.exclusions.count), reasons: [...new Set(input.exclusions.reasons.map(datasetCaptureIssue))].sort() };
  const issues = [...new Set(input.issues.map(datasetCaptureIssue))].sort();
  if ((exclusions.count === 0) !== (exclusions.reasons.length === 0)) throw new TypeError("capture.invalid_exclusions");
  if ((input.state === "complete" && issues.length > 0) || (input.state === "incomplete" && issues.length === 0)) throw new TypeError("capture.invalid_completeness");
  return { captureId, recordCount, byteCount, chunkCount, digest: input.digest, state: input.state, exclusions, issues };
}
