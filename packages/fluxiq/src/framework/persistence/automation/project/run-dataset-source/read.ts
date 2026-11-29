import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";

/** Absence of retained provenance never implies that historical rows were complete. */
export function readAutomationStudioRunDatasetSource(json: string | null): AutomationStudioRecordSourceLineage {
  return json === null ? { datasetCaptures: [], sourceState: "legacy_unknown" } : JSON.parse(json) as AutomationStudioRecordSourceLineage;
}
