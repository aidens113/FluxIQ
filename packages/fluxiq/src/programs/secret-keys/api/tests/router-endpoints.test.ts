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
    recordDiscoveredModels: vi.fn(async () => undefined),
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

  it("propagates the authenticated request actor so probe-key and discover-models authorize saved Google keys under real SecretKeyAccess authority while rejecting forged sessions", async () => {
    const { ClientGatewayService } = await import("../../../../client-gateway/index.ts");
    const { AesGcmSecretKeyHostProtection } = await import("../../../../platform/custody/protection/index.ts");
    const { IdentityAccessService } = await import("../../../identity-access/index.ts");
    const { authenticatedModelKeyPorts, localSecretKeyUseAuthority } = await import("../../../_shared/key-access/index.ts");
    const { createProgramModelRouterBridge } = await import("../../../_shared/model-router-bridge.ts");
    const { SecretKeysService } = await import("../../runtime/service.ts");
    const { randomBytes } = await import("node:crypto");

    const api = new GlobalProgramApiRegistry();
    const identity = new IdentityAccessService();
    const gateway = new ClientGatewayService();
    const hostKey = randomBytes(32);
    let keysService!: InstanceType<typeof SecretKeysService>;
    keysService = new SecretKeysService({
      hostProtection: new AesGcmSecretKeyHostProtection(() => ({ keyId: "test.host.key", key: hostKey })),
      protectionStoreId: "test-store",
      useAuthority: (input) =>
        localSecretKeyUseAuthority({ identity, gateway, keys: keysService, api })(input)
    });
    const sessionKeyPorts = authenticatedModelKeyPorts(keysService, gateway);
    const seenHeaders: Array<Record<string, string>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seenHeaders.push((init?.headers as Record<string, string>) ?? {});
      return new Response(
        JSON.stringify({
          models: [
            { name: "models/gemini-1.5-pro", supportedGenerationMethods: ["generateContent"] },
            { name: "models/imagen-3.0-generate-002", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-3-flash-preview", supportedGenerationMethods: ["generateContent"] }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const bridge = createProgramModelRouterBridge({
      secretKeys: keysService,
      sessionKeyPorts,
      fetchImpl: fetchMock
    });
    registerSecretKeysRouterEndpoints(api, bridge.service);

    await identity.upsertRole({
      id: "owner",
      permissions: ["programs.read", "programs.write", "secrets.manage"]
    });
    const created = await identity.upsertUser({
      username: "alice",
      displayName: "Alice",
      password: "correct-horse-battery-staple",
      roleId: "owner"
    });
    const session = await identity.createSession(created.id);
    const realActor = {
      sessionId: session.id,
      userId: created.id,
      roleId: "owner",
      permissions: ["programs.read", "programs.write", "secrets.manage"] as Array<"programs.read" | "programs.write" | "secrets.manage">
    };
    const key = await keysService.createKey({
      name: "Google AI Studio key",
      value: "AIzaSyTestGoogleKey1234567890",
      kind: "llm",
      provider: "google",
      createdBy: created.id
    });

    const probeRes = await api.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.probeKey,
      scope: {},
      payload: { keyId: key.id },
      actor: realActor
    });
    expect(probeRes.ok).toBe(true);
    expect((probeRes.payload as { ok: boolean; discoveredModels?: string[] }).ok).toBe(true);
    expect((probeRes.payload as { discoveredModels?: string[] }).discoveredModels).toEqual([
      "gemini-3-flash-preview",
      "gemini-2.5-flash",
      "gemini-1.5-pro"
    ]);
    expect(seenHeaders[0]?.["x-goog-api-key"]).toBe("AIzaSyTestGoogleKey1234567890");

    const discoverRes = await api.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.discoverModels,
      scope: {},
      payload: { provider: "google", keyId: key.id },
      actor: realActor
    });
    expect(discoverRes.ok).toBe(true);
    expect((discoverRes.payload as { ok: boolean; models: Array<{ id: string }> }).models.map((m) => m.id)).toEqual([
      "gemini-3-flash-preview",
      "gemini-2.5-flash",
      "gemini-1.5-pro"
    ]);

    // A forged/unknown session must still be refused by SecretKeyAccess authority.
    const forgedRes = await api.call({
      programId: "secret-keys",
      endpoint: SECRET_KEYS_ENDPOINTS.discoverModels,
      scope: {},
      payload: { provider: "google", keyId: key.id },
      actor: { ...realActor, sessionId: "forged-session-id" }
    });
    expect(forgedRes.ok).toBe(false);
    expect(forgedRes.error).toContain("Secret key use is not authorized.");

    await bridge.close();
  });
});
