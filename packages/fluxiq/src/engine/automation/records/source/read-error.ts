import type { AutomationStudioDatasetCaptureReceipt } from "@fluxiq/contracts/records";

/** A source failure carries only canonical receipts and a stable code, never source bytes or parser text. */
export class AutomationStudioDatasetCaptureReadError extends Error {
  constructor(code: string, readonly datasetCaptures: readonly AutomationStudioDatasetCaptureReceipt[] = []) {
    super(code);
    this.name = "AutomationStudioDatasetCaptureReadError";
  }
}
