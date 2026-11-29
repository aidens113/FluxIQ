/** Database-owned mutable head; public receipts never expose the internal writing state. */
export type DatasetCaptureRow = {
  capture_id: string;
  dataset_id: string;
  scope_key: string;
  state: "writing" | "complete" | "incomplete" | "failed";
  record_count: number;
  byte_count: number;
  chunk_count: number;
  next_part_index: number;
  open_record_bytes: number;
  digest: string | null;
  exclusions_json: string;
  issues_json: string;
};
