// What a failed provider call is charged.
//
// **The rule.** What the call reported or was measured at, where it carries that
// (`./contracts.ts`, `paid`; `./reply-account.ts`, `usage`). Nothing, where
// nothing was sent or the provider refused the request before generating: an
// HTTP refusal, a rejected key, an empty balance, a rate limit, a redirect.
// Everything else was sent, or may have been, and nobody said what it cost: it is
// charged what it was held at, because the provider may well have billed it.
//
// **Both halves have cost money.** `run-mwodpw10-3d5748ab` attempt 2 was charged
// $1.4233 for three judge calls the provider refused and never billed, and the
// Flow's purse emptied (t966); so a refusal is charged nothing. And a call that
// was sent and lost was then charged nothing too, so a model that kept starting
// replies and dropping them was paid for without end while the purse, which is
// what ends a run, never moved (t1131 finding 5).
//
// Decided by what the call carries, how far it got and its code, never by words.

import type { AutomationStudioLlmUsageSummary } from "../contracts/index.ts";
import type { AutomationStudioLlmProviderErrorCode, normalizedAutomationStudioLlmProviderFailure } from "./contracts.ts";

export type AutomationStudioLlmProviderFailureCharge =
  /** Nothing was sent, or the provider refused before generating. */
  | { kind: "nothing" }
  /** What it reported or was measured at. One with no cost is charged its tokens, and its hold in money. */
  | { kind: "measured"; usage: AutomationStudioLlmUsageSummary }
  /** Sent, or not known not to have been, and nothing measured: what it was held at. */
  | { kind: "held" };

/** The codes of an answer that refused the request before anything was generated. */
const REFUSED: ReadonlySet<string> = new Set<AutomationStudioLlmProviderErrorCode>([
  "llm.provider_auth_failed",
  "llm.provider_balance_exhausted",
  "llm.provider_rate_limited",
  "llm.provider_asked_to_wait",
  "llm.provider_redirect_rejected",
  "llm.provider_http_error",
  "llm.provider_secret_unavailable",
  "llm.provider_input_budget_exceeded"
]);

export function automationStudioLlmProviderFailureCharge(failure: Pick<ReturnType<typeof normalizedAutomationStudioLlmProviderFailure>, "code" | "provenance" | "reply" | "paid">): AutomationStudioLlmProviderFailureCharge {
  const usage = failure.reply?.usage ?? failure.paid;
  if (usage) return { kind: "measured", usage };
  if (failure.provenance.providerInvocation === "not_attempted" || REFUSED.has(failure.code)) return { kind: "nothing" };
  return { kind: "held" };
}
