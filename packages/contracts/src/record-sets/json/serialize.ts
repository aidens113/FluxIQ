import { automationStudioRecordJsonFragments } from "./fragments.ts";
import type { AutomationStudioRecordJsonFormatting } from "./formatting.ts";

/** One logical row/value for stores needing a JSON string, assembled once from iterative fragments. */
export function serializeAutomationStudioRecordJson(value: unknown, canonical = false, formatting?: AutomationStudioRecordJsonFormatting): string {
  return [...automationStudioRecordJsonFragments(value, canonical, formatting)].join("");
}
