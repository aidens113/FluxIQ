import type { AutomationStudioDatasetCaptureChunk } from "../chunk.ts";

/** Exact original bytes. Digest/framing refer to the original whole chunk, not this slice. */
export type AutomationStudioDatasetCaptureReadbackFragment = AutomationStudioDatasetCaptureChunk & {
  /** Offset in decoded bytes; UTF-8 code points may span fragments. */
  byteOffset: number;
  chunkByteCount: number;
};
