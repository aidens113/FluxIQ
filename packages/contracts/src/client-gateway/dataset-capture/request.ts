import type { AutomationStudioDatasetCaptureBegin, AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureFailure, AutomationStudioDatasetCaptureFinish } from "../../dataset-captures/index.ts";

/** Ownership is supplied by the outstanding server command, never by this request. */
export type ClientGatewayDatasetCaptureRequest = { requestId: string; commandId: string } & (
  | { operation: "begin"; input: AutomationStudioDatasetCaptureBegin }
  | { operation: "append"; input: AutomationStudioDatasetCaptureChunk }
  | { operation: "finish"; input: AutomationStudioDatasetCaptureFinish }
  | { operation: "fail"; input: AutomationStudioDatasetCaptureFailure }
);
