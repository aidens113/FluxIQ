import type { AutomationStudioDatasetCaptureReceipt } from "../receipt.ts";
import type { AutomationStudioDatasetCaptureReadbackOwner } from "./owner.ts";
import type { AutomationStudioDatasetCaptureReadbackSource } from "./source.ts";

/** Authenticated metadata for one actually retained capture, independent of derived answers. */
export type AutomationStudioDatasetCaptureReadbackCapture = {
  receipt: AutomationStudioDatasetCaptureReceipt;
  owner: AutomationStudioDatasetCaptureReadbackOwner;
  source: AutomationStudioDatasetCaptureReadbackSource;
};
