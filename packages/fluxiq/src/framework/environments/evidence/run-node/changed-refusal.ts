import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioLlmEvidenceResendInvitation } from "../../../../runtime/llm/repeat-guard/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";

/** The mark of a refusal whose identical resend is accepted once (`AutomationStudioLlmEvidenceResendInvitation`). */
const RESEND: AutomationStudioLlmEvidenceResendInvitation = "accepted_once";

/**
 * The refusal of a node that is no longer the one shown under its id, with the view as it now stands, whose ids the model
 * may name next. It shows the node as it now reads, so the same call sent again names it as shown and is a new request,
 * not a repeat of one that failed: the refusal invites that one resend (`runtime/llm/repeat-guard/resend-admission.ts`,
 * t1142). Not invited, Core's repeat guard refused it unrun for ever where the node was a reading that moves on its own,
 * and a model whose only right move it was could make none (`engine-restart-during-run`, a tank's temperature).
 */
export function environmentChangedRefusal(context: EnvironmentCallContext, scope: { projectId: string; flowId: string }, view: EnvironmentView, path: string, id: string): AutomationStudioLlmEvidenceToolExecutionResult {
  const rendering = context.views.present(scope, view);
  return environmentRefusal("environment.node.changed", `Node ${id} has changed since it was shown. Nothing was done; here is the ${context.environment.words.view} as it stands now.`, { parameter: path, view: rendering.text, settled: rendering.settled, diagnostics: { resend: RESEND } });
}
