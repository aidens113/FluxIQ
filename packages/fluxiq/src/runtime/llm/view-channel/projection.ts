import { automationStudioLlmEvidenceCurrentView } from "../decision-context/current-view.ts";
import type { AutomationStudioLlmEvidenceEntry } from "../context-window.ts";
import type { AutomationStudioLlmPageChannel } from "./channel.ts";

/** @deprecated Views are delivered whole. No new split deliveries are produced. */
export type AutomationStudioLlmPageSplit = { parts: number; shown: readonly number[] };

/** @deprecated Compatibility projection onto generic current-view semantics; budgets, differences and parts are retired. */
export function automationStudioLlmPageChannelProjection(
  records: readonly AutomationStudioLlmEvidenceEntry[],
  channel: AutomationStudioLlmPageChannel
): { history: AutomationStudioLlmEvidenceEntry[]; window?: AutomationStudioLlmEvidenceEntry; split: ReadonlyMap<string, AutomationStudioLlmPageSplit> } {
  const { history, currentView } = automationStudioLlmEvidenceCurrentView(records, [channel.member]);
  return { history, ...(currentView ? { window: currentView } : {}), split: new Map() };
}
