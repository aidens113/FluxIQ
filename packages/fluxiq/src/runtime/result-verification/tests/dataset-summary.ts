import type { AutomationStudioRunDatasetSummary } from "@fluxiq/contracts/automation";

/** A run's stored dataset summary, with any field overridden: what the result tests hang their rows on. */
export const datasetSummary = (fields: Partial<AutomationStudioRunDatasetSummary> = {}): AutomationStudioRunDatasetSummary => ({
  runId: "run-1",
  datasetId: "members",
  nodeIds: ["n2"],
  schemaDigest: "digest",
  recordCount: 240,
  truncated: false,
  invalidCount: 0,
  updatedAt: 3,
  ...fields
});
