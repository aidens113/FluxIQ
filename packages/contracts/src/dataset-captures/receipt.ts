import type { AutomationStudioDatasetCaptureRef } from "./ref.ts";

/** Byte integrity and retained counts do not assert the domain's source coverage. */
export type AutomationStudioDatasetCaptureReceipt = AutomationStudioDatasetCaptureRef & {
  state: "complete" | "incomplete" | "failed" | "legacy_unknown";
  /** Completed records, derived from committed contiguous record framing. */
  recordCount: number;
  byteCount: number;
  chunkCount: number;
  /** SHA-256 of the concatenated bytes, present only after finalization. */
  digest?: string;
  exclusions: { count: number; reasons: string[] };
  /** Stable generic codes, never source values or free-form diagnostics. */
  issues: string[];
};
