import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef } from "../../dataset-captures/index.ts";
import type { ClientGatewayDatasetCaptureRequest } from "./request.ts";

export type ClientGatewayDatasetCaptureAck = { requestId: string; commandId: string } & (
  | { ok: true; operation: "begin"; result: AutomationStudioDatasetCaptureRef }
  | { ok: true; operation: "append"; result: { nextSequence: number } }
  | { ok: true; operation: "finish" | "fail"; result: AutomationStudioDatasetCaptureReceipt }
  | { ok: false; operation: ClientGatewayDatasetCaptureRequest["operation"]; code: "capture.unsupported" | "capture.not_authorized" | "capture.invalid_request" | "capture.invalid_chunk" | "capture.storage_failed" | "capture.interrupted" | "capture.command_closed" | "capture.conflict" }
);
