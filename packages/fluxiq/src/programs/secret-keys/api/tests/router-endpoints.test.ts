import { describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_ROUTER_SETTINGS, type ModelRouterStatus } from "@fluxiq/contracts/platform";
import type { ModelRouterService } from "../../../../runtime/models/router/index.ts";
import { GlobalProgramApiRegistry } from "../../../_shared/api.ts";
import { SECRET_KEYS_ENDPOINTS } from "../contracts.ts";
import { registerSecretKeysRouterEndpoints } from "../router-endpoints.ts";

function makeStubRouter(): ModelRouterService {
  let settings = { ...DEFAULT_MODEL_ROUTER_SETTINGS };
  const status = (): ModelRouterStatus => ({
    settings,
    keys: [],
    circuitBreakers: [],
    endpointHealth: [],
    discoveredModels: { groq: ["llama-3.3-70b-versatile"] },
    updatedAtMs: 1_000
  });
  return {
    complete: vi.fn(),
    getStatus: vi.fn(async () => status()),
    updateSettings: vi.fn(async (patch) => {
      settings = { ...settings, ...patch };
      return status();
    }),
    probeKey: vi.fn(async (input) => ({
      ...(input.keyId ? { keyId: input.keyId } : {}),
      provider: input.provider ?? "groq",
      ok: true,
      outcome: "answered" as const,
      latencyMs: 42,
      discoveredModels: ["llama-3.3-70b-versatile"]
    })),
    probeEndpoints: vi.fn(async () => ({ probedAtMs: 2_000, results: [] })),
    discoverModels: vi.fn(async (input) => ({
      provider: input.provider,
      ok: true,
      models: [{ id: "m1" }],
      excludedCount: 0,
      fetchedAtMs: 3_000
    })),
    resetKeyHealth: vi.fn(async () => undefined),
    collectSecretsForRedaction: vi.fn(async () => [])
  };
}

describe("secret-keys router endpoints", () => {
  it("registers and dispatches router-status, update-router-settings, probe-key, probe-endpoints, and discover-models", async () => {
    const registry = new GlobalProgramApiRegistry();
    const router = makeStubRouter();
    registerSecretKeysRouterEndpoints(registry, router);
    const actor = { sessionId: "s1", userId: "u1", roleId: "owner", permissions: ["programs.read", "secrets.manage"] as const };

    const statusRes = await registry.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.routerStatus,
      scope: {},
      actor: { ...actor, permissions: [...actor.permissions] }
    });
    expect(statusRes.ok).toBe(true);
    expect((statusRes.payload as ModelRouterStatus).settings.paidPolicy).toBe("on_free_exhaustion");

    const patchRes = await registry.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.updateRouterSettings,
      scope: {},
      payload: { paidPolicy: "never", maxEndpointFallbacks: 5 },
      actor: { ...actor, permissions: [...actor.permissions] }
    });
    expect(patchRes.ok).toBe(true);
    expect((patchRes.payload as ModelRouterStatus).settings.paidPolicy).toBe("never");

    const probeKeyRes = await registry.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.probeKey,
      scope: {},
      payload: { provider: "openai", value: "sk-test-secret" },
      actor: { ...actor, permissions: [...actor.permissions] }
    });
    expect(probeKeyRes.ok).toBe(true);
    expect(JSON.stringify(probeKeyRes.payload)).not.toContain("sk-test-secret");

    const badProbeRes = await registry.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.probeKey,
      scope: {},
      payload: { provider: "not_a_provider" },
      actor: { ...actor, permissions: [...actor.permissions] }
    });
    expect(badProbeRes.ok).toBe(false);

    const probeEpRes = await registry.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.probeEndpoints,
      scope: {},
      payload: { force: true },
      actor: { ...actor, permissions: [...actor.permissions] }
    });
    expect(probeEpRes.ok).toBe(true);

    const discoverRes = await registry.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.discoverModels,
      scope: {},
      payload: { provider: "nvidia" },
      actor: { ...actor, permissions: [...actor.permissions] }
    });
    expect(discoverRes.ok).toBe(true);
    expect(router.discoverModels).toHaveBeenCalledWith(expect.objectContaining({ provider: "nvidia" }));
  });
});
