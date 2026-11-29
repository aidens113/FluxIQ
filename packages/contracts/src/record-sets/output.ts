import type { AutomationStudioRecordProcessing } from "./process/index.ts";
import type { AutomationStudioRecordSchema } from "./schema.ts";

/** How a capture meets rows already stored for the same dataset in the same run. */
export const AUTOMATION_STUDIO_RECORD_WRITE_MODES = Object.freeze(["append", "replace"] as const);

export type AutomationStudioRecordWriteMode = (typeof AUTOMATION_STUDIO_RECORD_WRITE_MODES)[number];

/** Declaration bounds and deprecated historical capture limits, retained for source compatibility only. */
export const AUTOMATION_STUDIO_RECORD_OUTPUT_LIMITS = Object.freeze({
  /** Letters, digits, `.`, `_`, `:`, and `-`, 1-200 characters; `.` and `..` are refused. */
  datasetIdPattern: /^[A-Za-z0-9._:-]{1,200}$/u,
  labelMaxLength: 200,
  /** Dot-separated segments of letters, digits, `_`, and `-`. */
  recordsPathMaxLength: 200,
  recordsPathMaxSegments: 8,
  /** @deprecated Historical default; no capture or computation uses this bound. */
  maxRecordsDefault: 1_000,
  /** @deprecated Historical ceiling; no capture or computation uses this bound. */
  maxRecordsCeiling: 10_000,
  /** @deprecated Rows are validated without a byte ceiling. */
  rowMaxBytes: 64 * 1024,
  /** @deprecated JSON is validated iteratively without a depth ceiling. */
  jsonCellMaxDepth: 32,
  /** @deprecated Complete dataset storage has no total row ceiling. */
  maxRowsPerDatasetPerRun: 100_000
});

/**
 * Declares that a node's output carries rows to store as a dataset. Validate
 * any value that crossed a process or storage boundary with
 * `parseAutomationStudioRecordOutput`.
 */
export type AutomationStudioRecordOutput = {
  /** Absent/answer saves a durable answer. Intermediate validates and returns rows for computation only; it never writes or clears a dataset. */
  purpose?: "answer" | "intermediate";
  datasetId: string;
  label?: string;
  /** Dot-separated path to the row array inside the node's `result` output. Required: Core never assumes one. */
  recordsPath: string;
  schema: AutomationStudioRecordSchema;
  writeMode: AutomationStudioRecordWriteMode;
  /** @deprecated Accepted on saved declarations, never limits capture or computation. Intentional answer limits use process.limit. */
  maxRecords?: number;
  /**
   * How the dataset's collected rows become its answer when the run ends
   * (`processAutomationStudioRecordRows`). Absent: the default, every collected
   * row in capture order with exact repeats dropped.
   */
  process?: AutomationStudioRecordProcessing;
};
