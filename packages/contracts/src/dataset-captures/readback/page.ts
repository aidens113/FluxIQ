import type { AutomationStudioDatasetCaptureReceipt } from "../receipt.ts";
import type { AutomationStudioDatasetCaptureReadbackOwner } from "./owner.ts";
import type { AutomationStudioDatasetCaptureReadbackSource } from "./source.ts";
import type { AutomationStudioDatasetCaptureReadbackFragment } from "./fragment.ts";

/** Exhaustion means the committed snapshot was read; receipt state still governs completeness. */
export type AutomationStudioDatasetCaptureReadbackPage = {
  capture: {
    receipt: AutomationStudioDatasetCaptureReceipt;
    owner: AutomationStudioDatasetCaptureReadbackOwner;
    source: AutomationStudioDatasetCaptureReadbackSource;
  };
  fragments: AutomationStudioDatasetCaptureReadbackFragment[];
  page: { nextCursor: string | null; exhausted: boolean };
};
