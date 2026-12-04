// What a failed call is charged, by what it carries and how far it got (t1131 finding 5, t966).

import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_LLM_PROVIDER_CALL_ERROR_CODES, AUTOMATION_STUDIO_LLM_PROVIDER_PREFLIGHT_ERROR_CODES, AutomationStudioLlmProviderError, automationStudioLlmProviderFailureCharge, normalizedAutomationStudioLlmProviderFailure, type AutomationStudioLlmProviderErrorCode } from "../index.ts";

const charge = (error: unknown) => automationStudioLlmProviderFailureCharge(normalizedAutomationStudioLlmProviderFailure(error));
const typed = (code: AutomationStudioLlmProviderErrorCode) => new AutomationStudioLlmProviderError(code, "failed");
const coded = (code: string) => Object.assign(new Error("failed"), { code });

describe("what a failed provider call is charged", () => {
  it("t1131 finding 5: what it reported or was measured at, whatever its code", () => {
    const usage = { inputTokens: 100, outputTokens: 3, totalTokens: 103, estimatedCostUsd: 0.002 };
    for (const code of ["llm.provider_network_error", "llm.provider_timeout", "llm.provider_http_error", "llm.provider_output_invalid"] as const) {
      expect(charge(new AutomationStudioLlmProviderError(code, "failed", false, undefined, undefined, undefined, undefined, undefined, undefined, usage))).toEqual({ kind: "measured", usage });
    }
  });

  it("t1131 finding 5: its hold, where it was sent or may have been and nothing was measured", () => {
    for (const code of ["llm.provider_network_error", "llm.provider_timeout", "llm.provider_aborted", "llm.provider_malformed_response", "llm.provider_usage_invalid", "llm.provider_response_oversize"] as const) expect(charge(typed(code)), code).toEqual({ kind: "held" });
    for (const thrown of [new Error("the model broke"), "broke", new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }), undefined]) expect(charge(thrown)).toEqual({ kind: "held" });
  });

  it("t966: nothing, where the provider refused before generating or nothing was sent", () => {
    for (const code of ["llm.provider_auth_failed", "llm.provider_balance_exhausted", "llm.provider_rate_limited", "llm.provider_asked_to_wait", "llm.provider_redirect_rejected", "llm.provider_http_error", "llm.provider_secret_unavailable"] as const) expect(charge(typed(code)), code).toEqual({ kind: "nothing" });
    for (const code of AUTOMATION_STUDIO_LLM_PROVIDER_PREFLIGHT_ERROR_CODES) expect(charge(typed(code)), code).toEqual({ kind: "nothing" });
    // A connection that was never made: an unreachable service is polled for as long as it takes and costs nothing.
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]) expect(charge(new TypeError("fetch failed", { cause: { code } })), code).toEqual({ kind: "nothing" });
    expect(charge(new AggregateError([coded("ECONNREFUSED")], "all refused"))).toEqual({ kind: "nothing" });
    // One address refused and another lost part-way: that one may have been sent.
    expect(charge(new AggregateError([coded("ECONNREFUSED"), coded("ECONNRESET")], "both"))).toEqual({ kind: "held" });
  });

  it("answers for every code there is", () => {
    for (const code of AUTOMATION_STUDIO_LLM_PROVIDER_CALL_ERROR_CODES) expect(["nothing", "held"]).toContain(charge(typed(code)).kind);
  });
});
