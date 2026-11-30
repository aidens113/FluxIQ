import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";

/** Carries verified receipt metadata only; no source-bearing exception message escapes. */
export class ResultDataGraphSourceError extends Error {
  constructor(code: string, readonly source?: AutomationStudioRecordSourceLineage) {
    super(code);
    this.name = "ResultDataGraphSourceError";
  }
}
