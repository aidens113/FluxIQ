import type { AutomationStudioDatasetCaptureRef } from "../../dataset-captures/index.ts";
import type { EnvironmentDataAssumption } from "./assumption.ts";
import type { EnvironmentDataColumn } from "./column.ts";
import type { EnvironmentDataCondition } from "./condition.ts";
import type { EnvironmentDataCoverage } from "./coverage.ts";
import type { EnvironmentDataLeftOutRow } from "./left-out-row.ts";
import type { EnvironmentDataList } from "./list.ts";
import type { EnvironmentDataRow } from "./row.ts";

/**
 * What a client answers as the `data` of an action that returns rows: every
 * column it read, whether asked for or not, and every row its conditions kept,
 * never a sample of them. What the model is shown of it is Core's to decide.
 */
export type EnvironmentDataResult = {
  columns: readonly EnvironmentDataColumn[];
  /** Every row kept. Absent only where they were streamed as a dataset capture, which `recordsCapture` then names; its records are these rows. */
  rows?: readonly EnvironmentDataRow[];
  recordsCapture?: AutomationStudioDatasetCaptureRef;
  coverage: EnvironmentDataCoverage;
  list?: EnvironmentDataList;
  /** The keys of the columns the call asked for, in its order. Asking never leaves a column out of `columns` or `rows`. */
  asked?: readonly string[];
  assumptions?: readonly EnvironmentDataAssumption[];
  /** What the read's conditions did, where it was asked to apply any: each of them, and every item they turned down. */
  conditions?: { tested: readonly EnvironmentDataCondition[]; leftOut: readonly EnvironmentDataLeftOutRow[] };
};
