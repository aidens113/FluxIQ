// @fluxiq-test-group real-sql
import sqlite3 from "sqlite3";
import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ROUTER_SETTINGS } from "@fluxiq/contracts/platform";
import { createModelRouterSqliteStore } from "../store.ts";

describe("model-router sqlite store", () => {
  it("persists and reloads settings, key states, endpoint health, discovered models, and usage records", async () => {
    const db = new sqlite3.Database(":memory:");
    try {
      const store = createModelRouterSqliteStore(db);
      await store.initialize();
      await store.saveSettings({ ...DEFAULT_MODEL_ROUTER_SETTINGS, paidPolicy: "never" }, 1_000);
      await store.saveKeyState({
        keyId: "k1",
        status: "cooling",
        coolingUntilMs: 2_000,
        outOfCreditsUntilMs: null,
        consecutiveFailures: 1,
        lastError: "rate limited",
        lastUsedAtMs: 1_500,
        selectedSeq: 4,
        notInPlanUntil: {},
        updatedAtMs: 1_500
      });
      await store.saveEndpointHealth({
        endpointId: "groq/llama-3.3-70b-versatile",
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        status: "healthy",
        avgLatencyMs: 120,
        lastLatencyMs: 110,
        successCount: 3,
        failureCount: 0,
        consecutiveFailures: 0,
        coolingUntilMs: null,
        maxInputTokens: 8_000,
        lastProbedAtMs: 1_600,
        lastUsedAtMs: 1_700,
        lastError: null
      });
      await store.saveDiscoveredModels("groq", ["llama-3.3-70b-versatile"], 1_800);
      await store.recordUsage?.({ keyId: "k1", provider: "groq", model: "llama-3.3-70b-versatile", tokensIn: 100, tokensOut: 20, atMs: 1_900 });

      const loaded = await store.load();
      expect(loaded?.settings?.paidPolicy).toBe("never");
      expect(loaded?.settingsUpdatedAtMs).toBe(1_000);
      expect(loaded?.keyStates?.[0]?.keyId).toBe("k1");
      expect(loaded?.endpointHealth?.[0]?.maxInputTokens).toBe(8_000);
      expect(loaded?.discoveredModels?.groq).toEqual(["llama-3.3-70b-versatile"]);
    } finally {
      await new Promise<void>((resolve) => db.close(() => resolve()));
    }
  });
});
