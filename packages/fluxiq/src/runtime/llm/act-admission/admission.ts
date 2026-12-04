import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioActionConsequence } from "../../action-permission-requests/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../evidence-loop.ts";

/**
 * What a call asks right before it sends its act, once its targets are found
 * and its permission is given, when its domain says it asks here
 * (`AutomationStudioLlmEvidenceRuntimeBinding.admitsActsAtSend`). Core asks its
 * record of what the task did, and stores that the act began where it lasts.
 *
 * - `parameters`: the form it is sent in, every target as the Flow keeps it
 *   (what `draft.ranWith.parameters` would be).
 * - `consequences`: the classes it was gated on, its own and the model's; empty
 *   for an act that does not last, which is asked too, since a repeat of an act
 *   already done is refused whatever the repeat declares.
 * - `what` and `where`: a person's words for it, where the caller has them.
 *
 * `admitted: true` means it is on the record and may be sent. Otherwise nothing
 * is sent, and `answer` is the call's answer as it is to be given. A call asks
 * once: asked again, inside the same call, it is answered the same and begins
 * nothing twice. A call that never asks sent nothing.
 */
export type AutomationStudioLlmActAdmission = (act: {
  parameters: JsonObject;
  consequences: readonly AutomationStudioActionConsequence[];
  what?: string;
  where?: string;
}) => Promise<{ admitted: true } | { admitted: false; answer: AutomationStudioLlmEvidenceToolExecutionResult }>;
