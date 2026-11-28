import type { AutomationStudioRecordSortKey } from "../process/index.ts";

/** Host-resolved read output selection, after complete capture and separate from saved answer processing. */
export type AutomationStudioRecordSelection = {
  limit?: number;
  sort?: AutomationStudioRecordSortKey[];
  dedupe?: { by: string[] };
};
