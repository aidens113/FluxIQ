// A provider failure with what its call cost and how far it got, as an adapter
// knows them only where the failure is finally caught. Everything else about the
// failure stays as it was thrown.

import { AutomationStudioLlmProviderError, type AutomationStudioLlmProviderFailureProvenance } from "./contracts.ts";
import type { AutomationStudioLlmUsageSummary } from "../contracts/index.ts";

/** `error` with `paid` where it carries none of its own, and with `provenance` where one is given. */
export function automationStudioLlmProviderErrorAccountedFor(error: AutomationStudioLlmProviderError, known: { paid?: AutomationStudioLlmUsageSummary | undefined; provenance?: AutomationStudioLlmProviderFailureProvenance | undefined }): AutomationStudioLlmProviderError {
  const paid = error.paid ?? known.paid;
  if (paid === error.paid && !known.provenance) return error;
  return new AutomationStudioLlmProviderError(error.code, error.message, error.retryable, error.status, known.provenance ?? error.provenance, error.responseBody, error.refusal, error.reply, error.inputSize, paid, error.retryAfterMs);
}
