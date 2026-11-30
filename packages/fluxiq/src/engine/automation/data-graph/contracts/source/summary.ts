import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { ResultDataGraphSourceBinding } from "../../../../../flows/executable/result-data-graph/index.ts";

export type ResultDataGraphSourceSummary = {
  binding: ResultDataGraphSourceBinding;
  occurrenceCount: number;
  originalRecordCount: number;
  selectedRecordCount: number;
  source: AutomationStudioRecordSourceLineage;
  occurrences: readonly { occurrenceId: string; originalRecordCount: number; selectedRecordCount: number; source: AutomationStudioRecordSourceLineage }[];
};
