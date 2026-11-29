/** One record part. Sequences, record indexes and part indexes start at zero. */
export type AutomationStudioDatasetCaptureChunk = {
  captureId: string;
  sequence: number;
  recordIndex: number;
  partIndex: number;
  finalPart: boolean;
  /** Canonical base64 of opaque bytes. A part can split a UTF-8 code point. */
  bytesBase64: string;
  /** Lowercase SHA-256 of this part's decoded bytes. */
  digest: string;
};
