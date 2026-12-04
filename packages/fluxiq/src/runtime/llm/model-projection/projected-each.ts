import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioLlmModelProjection } from "./projection.ts";

/**
 * Each record as the bound domain lets a model read it, for a part of Core that
 * writes records into text: text is never read by a projection, so what goes
 * into it is projected first. Absent a projection, the records as they are.
 */
export function automationStudioLlmProjectedEach<Item extends object>(project: AutomationStudioLlmModelProjection | undefined, items: readonly Item[]): readonly Item[] {
  return project === undefined ? items : items.map((item) => project(item as unknown as JsonObject) as unknown as Item);
}
