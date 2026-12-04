// The long part of what the draft entry says, sent once in the head.
//
// The draft is rewritten on nearly every call: it lists every step, so its text
// changed on 40 of the 51 decisions of `run-mw37vz9n-a77a02c2`, and it stays where
// it was, whole, after the cached part of the request. Sending it only when it
// changes costs more, not less: each copy stays in every later request (2.75x the
// input tokens, an estimated $0.36 more on that run), and one copy moved about saves
// $0.04. What does not change is its guidance, about 4K of its characters. That
// goes in front of the window, where it is read from cache, and the entry keeps
// only what is said conditionally. The model reads the same words and the whole
// list of steps on every decision.
//
// A loop that drafts has the guide in its head from its first decision, before there is a draft to
// show, in the same words: a head that gained it later would re-send the whole window once, a cache
// miss every run. The loop's own entry is untouched: only what goes on the wire changes.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { AUTOMATION_STUDIO_FLOW_DRAFT_GUIDES, AUTOMATION_STUDIO_FLOW_DRAFT_TOOL_ID } from "../../flow-authoring/draft/index.ts";

type Entry = { callId: string; toolId: string; value: JsonValue };

const headed = (guide: string) => `How to read the core.flow_draft entry, which is "here" below. ${guide}`;

/**
 * The guide's words on the head, and the window with them taken off its draft entry. A loop that `drafts` has the guide from its first
 * decision, with no draft entry yet; one that does not, and shows no draft entry, has none. An entry saying something else stays as it is.
 */
export function automationStudioLlmLiftDraftGuide(evidence: readonly Entry[], drafts = false): { guide?: string; evidence: readonly Entry[] } {
  const always = drafts ? { guide: headed(AUTOMATION_STUDIO_FLOW_DRAFT_GUIDES[0]!) } : {};
  const draft = evidence.find((entry) => entry.toolId === AUTOMATION_STUDIO_FLOW_DRAFT_TOOL_ID);
  const value = draft?.value;
  if (!draft || !isRecord(value) || typeof value.instruction !== "string") return { ...always, evidence };
  const said = value.instruction;
  const guide = AUTOMATION_STUDIO_FLOW_DRAFT_GUIDES.find((words) => said.startsWith(words));
  if (guide === undefined) return { ...always, evidence };
  const { instruction: _instruction, ...rest } = value;
  const left = said.slice(guide.length).trim();
  const lifted: Entry = { ...draft, value: { ...rest, ...(left ? { instruction: left } : {}) } };
  return { guide: headed(guide), evidence: evidence.map((entry) => entry === draft ? lifted : entry) };
}

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
