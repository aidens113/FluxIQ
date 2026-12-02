// Immutable historical results plus the full current-view tail.
// Declared view members become references on their first appearance; appending
// evidence never rewrites an earlier historical result. Raw evidence stays whole
// for recall and execution. No entry, view member or row is ranked or truncated.
// A deprecated channel declaration adds its member to the same declared view
// keys. All declared members receive immutable historical references and the
// latest whole value in the trailing `core.current_view` entry.
import type { JsonValue } from "../../core/index.ts";
import { automationStudioLlmEvidenceCurrentView } from "./decision-context/index.ts";
import { AUTOMATION_STUDIO_LLM_PASSING_NOTE_TOOL_IDS } from "./evidence-moves/index.ts";
import type { AutomationStudioLlmPageChannel } from "./view-channel/index.ts";

/** One evidence entry as a decision is shown it, and as the loop holds it. */
export type AutomationStudioLlmEvidenceEntry = { callId: string; toolId: string; value: JsonValue };

/** Legacy public key, retained for consumers of older projections; no longer emitted. */
export const AUTOMATION_STUDIO_LLM_EVIDENCE_SUPERSEDED_KEY = "supersededBy";

/**
 * Keep every historical result in call order, projecting declared view members
 * immediately into immutable references to their own original call and group.
 * Append one full current-view tail.
 * Undeclared data is kept whole and in its original property order; without
 * declared view keys no client view is invented. The input is never mutated.
 *
 * Core's passing notes (`./evidence-moves/evidence-that-moves.ts`) come after every
 * result rather than where they arose. A newer note or a later call takes one out,
 * and its call id renumbers, so one left among the results rewrote everything sent
 * after it: nine of the 51 decisions of `run-mw37vz9n-a77a02c2` re-sent up to 11K
 * characters that way. Each note names what it answers, so it reads the same.
 */
export function automationStudioLlmEvidenceContextWindow(
  records: readonly AutomationStudioLlmEvidenceEntry[],
  observedStateKeys: readonly string[] = [],
  pageChannel?: AutomationStudioLlmPageChannel
): AutomationStudioLlmEvidenceEntry[] {
  // Legacy declarations join the generic declared keys and follow the same
  // reference/current-view projection as every other declared member.
  const keys = pageChannel ? [...new Set([...observedStateKeys, pageChannel.member])] : observedStateKeys;
  const { history, currentView } = automationStudioLlmEvidenceCurrentView(records, keys);
  const passing = (entry: AutomationStudioLlmEvidenceEntry): boolean => AUTOMATION_STUDIO_LLM_PASSING_NOTE_TOOL_IDS.has(entry.toolId);
  return [...history.filter((entry) => !passing(entry)), ...history.filter(passing), ...(currentView ? [currentView] : [])];
}
