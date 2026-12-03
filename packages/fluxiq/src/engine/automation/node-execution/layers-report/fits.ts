import { automationStudioLayersReportBytes } from "./bytes.ts";
import { AUTOMATION_STUDIO_LAYERS_REPORT } from "./limit.ts";

/**
 * Whether the dispatch's report fits what the attempt may still keep, and the bytes the attempt has then kept.
 * `kept` is what the attempt's earlier dispatches reported and kept (`./limit.ts`).
 */
export function automationStudioLayersReportFits(payload: unknown, kept: number): { fits: boolean; kept: number } {
  const room = AUTOMATION_STUDIO_LAYERS_REPORT.maxBytes - kept;
  const size = automationStudioLayersReportBytes(payload, room);
  return size > room ? { fits: false, kept } : { fits: true, kept: kept + size };
}
