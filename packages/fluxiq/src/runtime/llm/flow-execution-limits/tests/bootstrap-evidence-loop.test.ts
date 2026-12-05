import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS, AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST, AUTOMATION_STUDIO_SESSION_KEY_PROVIDER_DEFAULTS } from "../../index.ts";
import { automationStudioFlowBootstrapEvidenceLoopLimits } from "../bootstrap-evidence-loop.ts";

// No clock ends a build (t1131): the nine-minute deadline (540 000 ms) is gone,
// and only the result, the purse, a person's Stop or loop detection end one.
describe("the Flow Bootstrap deadline", () => {
  it("is not there: the loop's budget carries no duration, whatever the resolution says", () => {
    expect(automationStudioFlowBootstrapEvidenceLoopLimits({}, 0.25).loop.budget).not.toHaveProperty("maxDurationMs");
    expect(automationStudioFlowBootstrapEvidenceLoopLimits({ maxTotalTokensPerRun: 600_000 }, 1).loop.budget).not.toHaveProperty("maxDurationMs");
  });
});

// The build used to stop at the grant's call count, 26 by default, while still
// progressing (`run-mubs2sme-75efe4a4`). It is now handed the run's own bounds.
describe("the Flow Bootstrap budget", () => {
  it("is the resolution's token budget, its per-call worst case and the run's purse", () => {
    const limits = automationStudioFlowBootstrapEvidenceLoopLimits({
      maxTotalTokensPerRun: 600_000,
      tokenLimits: { maxInputTokens: 48_000, maxOutputTokens: 8_000, maxTotalTokens: 56_000 }
    }, 0.2);

    expect(limits.loop.budget).toEqual({ maxTotalTokens: 600_000, maxTokensPerDecision: 56_000, maxCostUsd: 0.2 });
  });

  // t1146: the model setup named the run cost ceiling ($0.25) as the run's total, and this took the lower of
  // that and the purse, so a $5 run was told about $0.25. The purse is the one figure now, whatever the setup is.
  it("is the run's purse as given, never lowered or raised by the model setup", () => {
    const provider = { metadata: { provider: "mock", model: "mock" }, runTask: async () => ({}) };
    const hostDefaults = { provider, ...AUTOMATION_STUDIO_SESSION_KEY_PROVIDER_DEFAULTS, tokenLimits: { ...AUTOMATION_STUDIO_SESSION_KEY_PROVIDER_DEFAULTS.tokenLimits } };
    for (const purseUsd of [0, 0.1, 0.25, 1, 5, 40]) {
      expect(automationStudioFlowBootstrapEvidenceLoopLimits(hostDefaults, purseUsd).loop.budget.maxCostUsd).toBe(purseUsd);
    }
    expect(hostDefaults).not.toHaveProperty("maxTotalEstimatedCostUsd");
    expect(hostDefaults).not.toHaveProperty("maxEstimatedCostUsd");
  });
});

// **No count of calls bounds a build (t1056).** A resolution's `maxCallsPerRun`, or a Flow's configured call count read
// into it, was the loop's backstop and a count the whole build was held to: `run-munnq7vz-98c3481c` was stopped at 48,
// and t1049's continuation "at its limit of 12 model calls" with money left. A purse is dollars, never a count of calls
// (user, 2026-11-24: "THERE SHOULDNT BE ANY ARBITRARY FUCKING CALL LIMIT THAT RANDOMLY JUST RESETS EVERYTHING").
describe("a declared call count", () => {
  it("bounds nothing: the loop is handed no turns, no calls and no declared count, whatever the resolution says", () => {
    for (const maxCallsPerRun of [1, 12, 26, 48, 500]) {
      // A resolution no longer has a call count to declare (t1056); one an old host still sends is read by nothing.
      const resolution = { maxCallsPerRun } as Record<string, unknown>;
      const limits = automationStudioFlowBootstrapEvidenceLoopLimits(resolution, 2);
      expect(limits).toEqual({ loop: { minToolCalls: 1, budget: { maxCostUsd: 2 } } });
      expect(limits.loop).not.toHaveProperty("maxIterations");
      expect(limits.loop).not.toHaveProperty("maxToolCalls");
      expect(limits).not.toHaveProperty("declaredCalls");
      expect(limits).not.toHaveProperty("maxConsecutiveUnusableDecisions");
    }
  });
});

describe("automationStudioFlowBootstrapEvidenceLoopLimits", () => {
  // The total was 64,000 bytes, then a 1 MiB backstop, and each decision was
  // shown a 24,000-byte window. Since 2026-09-30 the build hands the loop no
  // byte limit at all: every evidence entry is shown whole, and the only bound
  // on a request is the model's context window.
  // The one per-request ceiling is the model's context window, derived from the
  // model limits rather than restated (2026-09-30).
  it("holds a request only to the largest model context window", () => {
    expect(AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST).toBe(Math.max(...Object.values(AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS).map((limits) => limits.contextTokens)));
    expect(AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST).toBe(1_000_000);
  });

  it("hands the loop no evidence byte limit and no per-call share of the purse", () => {
    const limits = automationStudioFlowBootstrapEvidenceLoopLimits({}, 0.25);
    expect(limits.loop).not.toHaveProperty("maxEvidenceBytes");
    expect(limits.loop).not.toHaveProperty("maxEvidenceContextBytes");
    expect(limits).not.toHaveProperty("maxEstimatedCostUsdPerCall");
  });
});
