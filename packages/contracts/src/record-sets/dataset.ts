import type { JsonObject } from "../core.ts";
import type { AutomationStudioRecordProcessingAccount } from "./process/index.ts";
import type { AutomationStudioRecordSchema } from "./schema.ts";
import type { AutomationStudioRecordSourceLineage } from "./source-lineage.ts";

/** Formats a run dataset can be exported as. */
export const AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS = Object.freeze(["csv", "json"] as const);

export type AutomationStudioRunDatasetExportFormat = (typeof AUTOMATION_STUDIO_RUN_DATASET_EXPORT_FORMATS)[number];

/** Inline response thresholds; larger exports stream without a total-data ceiling. */
export const AUTOMATION_STUDIO_RUN_DATASET_EXPORT_LIMITS = Object.freeze({
  /** Above either inline cap the export answers `tooLarge` with a streaming link instead. */
  inlineMaxRows: 10_000,
  inlineMaxBytes: 5 * 1024 * 1024
});

/** One dataset stored by one run. */
export type AutomationStudioRunDatasetSummary = {
  runId: string;
  datasetId: string;
  label?: string;
  /** Nodes that wrote rows to this dataset during the run. */
  nodeIds: string[];
  /** Digest of the stored schema (`storedAutomationStudioRecordSchema`). */
  schemaDigest: string;
  /** Rows a reader gets: the answer's when the dataset is processed (`processing.kept`), else the collected rows'. */
  recordCount: number;
  /** Historical or producer-reported truncation; storage never drops rows to enforce a count ceiling. */
  truncated: boolean;
  /** Original source coverage, independent of derived answer row counts. */
  sourceState?: AutomationStudioRecordSourceLineage["sourceState"];
  /** Distinct original captures referenced by the dataset's current batches. */
  sourceCaptureCount?: number;
  /** Rows refused by `validateAutomationStudioRecords`. */
  invalidCount: number;
  /** Epoch milliseconds. */
  updatedAt: number;
  /** Set once the dataset is processed: how its collected rows became its answer. Absent while unprocessed. */
  processing?: AutomationStudioRecordProcessingAccount;
};

/** One page of a run dataset's rows. `schema` is the stored schema, so no `exclude` field appears. */
export type AutomationStudioRunDatasetPage = {
  summary: AutomationStudioRunDatasetSummary;
  schema: AutomationStudioRecordSchema;
  rows: JsonObject[];
  nextCursor: string | null;
};
