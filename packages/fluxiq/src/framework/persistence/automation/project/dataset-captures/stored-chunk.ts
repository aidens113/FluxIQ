/** One independently persisted part; the store never holds a reconstructed record. */
export type DatasetCaptureStoredChunk = {
  capture_id: string;
  sequence: number;
  record_index: number;
  part_index: number;
  final_part: number;
  bytes_base64: string;
  digest: string;
};
