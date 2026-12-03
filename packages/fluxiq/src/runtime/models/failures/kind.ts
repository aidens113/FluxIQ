// Who can get a failed provider call past its failure: time, or a person.
//
// **`service`** is the model service not answering this time: a timeout, an
// unreachable network, a 429, a 408, a 5xx, or a throw nobody named. Asking again
// later may succeed, so it is asked again after a growing wait
// (`../retry/schedule.ts`) until it answers, the purse is gone or a person stops
// it. **`person`** is a refusal nothing but a person can clear: a key that was
// rejected, is missing or cannot be opened, a redirect off the provider's
// endpoint, and a 4xx that is no silence -- an unknown model, a request of a shape
// the provider does not take. Asking again would be refused the same way, so it is
// asked once and the run waits for the person. So does a call whose provider said
// to come back later than Core waits between asks, one that threw the same
// thing several times in a row with nothing to show it was sent, and one that ran
// out of time several times in a row with no sign of a reply: only time, or a
// person, gets past any of them (`../retry/call.ts`).
//
// Nothing for the rest: an empty balance (the budget gone, its own ending), a
// reply that arrived and could not be used, a cancellation, and a request Core
// refused before sending it, which the pre-send table answers for.
//
// Decided by the code and the status, never by a message.

import type { AutomationStudioLlmProviderErrorCode } from "./contracts.ts";

export type AutomationStudioLlmProviderFailureKind = "service" | "person";

/** What an untyped throw is normalized to: something threw, and no adapter said what. */
const UNNAMED_CODE = "llm.provider_request_failed";
const HTTP_ERROR_CODE = "llm.provider_http_error";
const SERVICE_CODES: ReadonlySet<string> = new Set<AutomationStudioLlmProviderErrorCode | typeof UNNAMED_CODE>(["llm.provider_timeout", "llm.provider_network_error", "llm.provider_rate_limited", UNNAMED_CODE]);
const PERSON_CODES: ReadonlySet<string> = new Set<AutomationStudioLlmProviderErrorCode>(["llm.provider_auth_failed", "llm.provider_secret_unavailable", "llm.provider_redirect_rejected", "llm.provider_asked_to_wait", "llm.provider_threw_the_same", "llm.provider_timed_out_the_same"]);
/** Client statuses that say the provider did not answer this request, rather than refused it. */
const SILENT_STATUSES: ReadonlySet<number> = new Set([408, 429]);

/** What can get a failure with this code and status past it (header), or nothing for one neither can. */
export function automationStudioLlmProviderFailureKind(failure: { code: string; status?: number | undefined }): AutomationStudioLlmProviderFailureKind | undefined {
  if (SERVICE_CODES.has(failure.code)) return "service";
  if (PERSON_CODES.has(failure.code)) return "person";
  if (failure.code !== HTTP_ERROR_CODE || !Number.isInteger(failure.status)) return undefined;
  const status = failure.status as number;
  if (SILENT_STATUSES.has(status) || (status >= 500 && status <= 599)) return "service";
  return status >= 400 && status <= 499 ? "person" : undefined;
}
