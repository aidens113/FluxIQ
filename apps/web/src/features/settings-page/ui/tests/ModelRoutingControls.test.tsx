import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RouterStatusResponse } from "fluxiq/secret-keys";
import { describe, expect, it } from "vitest";
import { ModelRoutingControls } from "../ModelRoutingControls";

const STATUS: RouterStatusResponse = {
  settings: {
    enabled: true,
    paidPolicy: "on_free_exhaustion",
    prefer: "smallest_sufficient",
    stickyEndpoints: true,
    maxEndpointFallbacks: 3,
    maxPaidAttempts: 2,
    attemptTimeoutMs: 25_000,
    autoProbe: false,
    overrides: { "anthropic/claude-haiku-5-5": "prefer" },
    endpoints: [],
    roleRoutes: {
      teacher: { provider: "openai", model: "gpt-4o-mini", paidPolicy: "never" }
    }
  },
  keys: [
    {
      keyId: "k1",
      name: "Ollama local",
      provider: "ollama",
      enabled: true,
      hasSecret: false,
      billingClass: "local",
      priority: 1,
      quotaGroup: null,
      accountId: null,
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKind: null,
      rpmLimit: null,
      rpdLimit: null,
      freeOnly: true,
      health: {
        status: "healthy",
        coolingUntilMs: null,
        outOfCreditsUntilMs: null,
        consecutiveFailures: 0,
        lastError: null,
        lastUsedAtMs: null,
        rpmUsed: 0,
        rpdUsed: 0,
        notInPlanModels: []
      },
      createdAtMs: 1,
      updatedAtMs: 1
    }
  ],
  circuitBreakers: [
    { provider: "groq", state: "open", failures: 4, openUntilMs: 999999 }
  ],
  endpointHealth: [
    {
      endpointId: "anthropic/claude-haiku-5-5",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      status: "healthy",
      avgLatencyMs: 320,
      lastLatencyMs: 280,
      successCount: 12,
      failureCount: 1,
      consecutiveFailures: 0,
      coolingUntilMs: null,
      maxInputTokens: 64000,
      lastProbedAtMs: 1,
      lastUsedAtMs: 2,
      lastError: null
    }
  ],
  discoveredModels: { ollama: ["qwen2.5:14b"] },
  updatedAtMs: 1
};

describe("ModelRoutingControls", () => {
  it("renders inline MeritRouter policy controls, all 5 roles, breaker badges, endpoint health, and Probe endpoints", () => {
    const html = renderToStaticMarkup(createElement(ModelRoutingControls, {
      routerStatus: STATUS,
      readOnly: false,
      onSaveSettings: async () => "",
      onProbeEndpoints: async () => ""
    }));
    expect(html).toContain("Routing &amp; failover");
    expect(html).toContain("Paid policy");
    expect(html).toContain("on_free_exhaustion");
    expect(html).toContain("smallest_sufficient");
    expect(html).toContain("Sticky endpoints");
    expect(html).toContain("Max endpoint fallbacks");
    expect(html).toContain("Max paid attempts");
    expect(html).toContain("Attempt timeout (ms)");
    expect(html).toContain("Auto-probe endpoints");
    for (const role of ["Assistant", "Builder", "Judge", "Teacher", "Goal compiler"]) {
      expect(html).toContain(`<strong>${role}</strong>`);
    }
    expect(html).toContain("groq");
    expect(html).toContain("Open");
    expect(html).toContain("anthropic/claude-haiku-5-5");
    expect(html).toContain("320 ms avg");
    expect(html).toContain("64,000 input tokens");
    expect(html).toContain("ollama/qwen2.5:14b");
    expect(html).toContain("Probe endpoints");
    expect(html).toContain("Save routing policy");
    expect(html).toContain("Override for anthropic/claude-haiku-5-5");
  });

  it("hides mutation buttons when readOnly is true", () => {
    const html = renderToStaticMarkup(createElement(ModelRoutingControls, {
      routerStatus: STATUS,
      readOnly: true
    }));
    expect(html).not.toContain("Save routing policy");
    expect(html).not.toContain("Probe endpoints");
    expect(html).not.toContain("Override for anthropic/claude-haiku-5-5");
    expect(html).toContain("Prefer");
  });

  it("shows a plain warning when router status could not be loaded", () => {
    const html = renderToStaticMarkup(createElement(ModelRoutingControls, {
      routerStatus: null,
      routerError: "Backend unavailable",
      readOnly: false
    }));
    expect(html).toContain("Backend unavailable");
  });
});
