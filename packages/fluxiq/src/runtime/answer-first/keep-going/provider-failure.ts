// A thrown error as the model provider failure it is: its code, its status and, where its adapter screened one, what the
// provider said. Read from a real provider error, or from a build failure projected from one, whose codes are the
// provider's under the build's own prefix (`../../flow-authoring/bootstrap/generation-failure/harness-failure.ts`).
// Nothing for any other throw. By class, code and status, never by a message.

import { parseAutomationStudioFlowBootstrapGenerationError } from "../../flow-authoring/bootstrap/generation-failure/index.ts";
import { AutomationStudioLlmProviderError, normalizedAutomationStudioLlmProviderFailure, type AutomationStudioLlmProviderRefusal } from "../../models/failures/index.ts";

export type AutomationStudioAnswerFirstProviderFailure = { code: string; status?: number | undefined; refusal?: AutomationStudioLlmProviderRefusal | undefined };

const BUILD_PREFIX = "flow_bootstrap.";
const PROVIDER_PREFIX = "llm.";
/** A throw nobody named, as the harness says it and as a build failure does. One that carries an issue code is a code the projection did not know, and is not one. */
const UNNAMED_CODE = "llm.provider_request_failed";
const BUILD_UNNAMED_CODE = "flow_bootstrap.provider_transport_unknown";

export function automationStudioAnswerFirstProviderFailure(error: unknown): AutomationStudioAnswerFirstProviderFailure | undefined {
  if (error instanceof AutomationStudioLlmProviderError) {
    const { code, status, refusal } = normalizedAutomationStudioLlmProviderFailure(error);
    return { code, status, refusal };
  }
  const diagnostic = parseAutomationStudioFlowBootstrapGenerationError(error);
  if (diagnostic?.stage !== "provider_request" || !diagnostic.code.startsWith(BUILD_PREFIX)) return undefined;
  const refusal = diagnostic.accounting?.providerRefusal;
  const code = diagnostic.code !== BUILD_UNNAMED_CODE ? `${PROVIDER_PREFIX}${diagnostic.code.slice(BUILD_PREFIX.length)}` : diagnostic.issueCodes?.length ? diagnostic.code : UNNAMED_CODE;
  return { code, status: refusal?.status ?? diagnostic.accounting?.providerStatus, refusal };
}
