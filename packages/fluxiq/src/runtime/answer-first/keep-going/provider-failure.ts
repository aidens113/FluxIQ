// A thrown error as the model provider failure it is: its code, its status and, where its adapter screened one, what the
// provider said. Read from a real provider error, or from a build failure projected from one, whose codes are the
// provider's under the build's own prefix (`../../flow-authoring/bootstrap/generation-failure/harness-failure.ts`).
// What was thrown comes with it where nobody named it, screened as the harness screened it. Nothing for any other throw. By
// class, code and status, never by a message.

import { parseAutomationStudioFlowBootstrapGenerationError } from "../../flow-authoring/bootstrap/generation-failure/index.ts";
import { AutomationStudioLlmProviderError, normalizedAutomationStudioLlmProviderFailure, type AutomationStudioLlmProviderErrorCode, type AutomationStudioLlmProviderRefusal, type AutomationStudioLlmProviderThrow } from "../../models/failures/index.ts";

export type AutomationStudioAnswerFirstProviderFailure = { code: string; status?: number | undefined; refusal?: AutomationStudioLlmProviderRefusal | undefined; thrown?: AutomationStudioLlmProviderThrow | undefined };

const BUILD_PREFIX = "flow_bootstrap.";
const PROVIDER_PREFIX = "llm.";
/** A throw nobody named, as the harness says it and as a build failure does. One that carries an issue code is a code the projection did not know, and is not one. */
const UNNAMED_CODE = "llm.provider_request_failed";
const BUILD_UNNAMED_CODE = "flow_bootstrap.provider_transport_unknown";
/** The call's own codes that a build failure has no name for and carries as its issue code. */
const CARRIED_CODES: ReadonlySet<string> = new Set<AutomationStudioLlmProviderErrorCode>(["llm.provider_asked_to_wait", "llm.provider_threw_the_same", "llm.provider_timed_out_the_same"]);

export function automationStudioAnswerFirstProviderFailure(error: unknown): AutomationStudioAnswerFirstProviderFailure | undefined {
  if (error instanceof AutomationStudioLlmProviderError) {
    const { code, status, refusal } = normalizedAutomationStudioLlmProviderFailure(error);
    return { code, status, refusal };
  }
  const diagnostic = parseAutomationStudioFlowBootstrapGenerationError(error);
  if (diagnostic?.stage !== "provider_request" || !diagnostic.code.startsWith(BUILD_PREFIX)) return undefined;
  const refusal = diagnostic.accounting?.providerRefusal;
  const carried = diagnostic.issueCodes?.find((issue) => CARRIED_CODES.has(issue));
  const code = diagnostic.code !== BUILD_UNNAMED_CODE ? `${PROVIDER_PREFIX}${diagnostic.code.slice(BUILD_PREFIX.length)}` : carried ?? (diagnostic.issueCodes?.length ? diagnostic.code : UNNAMED_CODE);
  return { code, status: refusal?.status ?? diagnostic.accounting?.providerStatus, refusal, thrown: diagnostic.providerThrow };
}
