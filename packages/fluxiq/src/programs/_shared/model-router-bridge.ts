// Connects Core's built-in MeritRouter engine to Secret Keys and SQLite persistence.
// Kept outside `programs/_shared/runtime.ts` so runtime wiring stays minimal and modular.

import { mkdirSync } from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";
import {
  normalizeModelProviderId,
  readModelKeyRouterMeta,
  type ModelBillingClass
} from "@fluxiq/contracts/platform";
import type { SymbolicLlmCompleter } from "../../framework/automation-service/service/fluxnode/symbolic/index.ts";
import { createModelRouterSqliteStore } from "../../framework/persistence/automation/model-router/index.ts";
import { getProviderCatalogEntry } from "../../runtime/models/catalog/index.ts";
import {
  currentModelRouterActor,
  createModelRouterService,
  type ModelRouterKeyRecord,
  type ModelRouterPersistencePort,
  type ModelRouterService
} from "../../runtime/models/router/index.ts";
import { AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX } from "../../runtime/conversations/commands/index.ts";
import { ClientGatewayRuntimeTransport } from "../../runtime/index.ts";
import type { AutomationStudioSessionKeyPorts } from "../../runtime/models/secrets/index.ts";
import type { SecretKeysService } from "../secret-keys/index.ts";

export type ProgramModelRouterBridge = {
  readonly service: ModelRouterService;
  close(): Promise<void>;
};

export type CreateProgramModelRouterBridgeOptions = {
  secretKeys: SecretKeysService;
  sessionKeyPorts: AutomationStudioSessionKeyPorts;
  /** Optional databases directory; when omitted, router state stays in memory. */
  databasesDir?: string | undefined;
  /** Optional principal resolver for server-initiated secret release (e.g. background probes / teacher calls). */
  resolvePrincipal?: ((ownerUserId: string) => { userId: string; sessionId: string } | null) | undefined;
  fetchImpl?: typeof fetch | undefined;
  now?: (() => number) | undefined;
};

const DEFAULT_REVEAL_TTL_MS = 10_000;

function defaultBillingClass(provider: ReturnType<typeof getProviderCatalogEntry>): ModelBillingClass {
  if (provider.local) return "local";
  if (provider.supportsFreeTier) return "free";
  return "paid";
}

/**
 * Instantiates Core's single `ModelRouterService` backed by Secret Keys metadata/values
 * and lazy SQLite persistence under `<databasesDir>/model-router.sqlite` (when `databasesDir` is set).
 */
export function createProgramModelRouterBridge(
  options: CreateProgramModelRouterBridgeOptions
): ProgramModelRouterBridge {
  let db: sqlite3.Database | undefined;
  let innerStore: ModelRouterPersistencePort | undefined;
  let closed = false;

  const ensureStore = (): ModelRouterPersistencePort => {
    if (innerStore) return innerStore;
    if (!options.databasesDir) {
      throw new Error("Model router SQLite store requested without databasesDir.");
    }
    mkdirSync(options.databasesDir, { recursive: true });
    db = new sqlite3.Database(path.join(options.databasesDir, "model-router.sqlite"));
    innerStore = createModelRouterSqliteStore(db);
    return innerStore;
  };

  const persistence: ModelRouterPersistencePort | undefined = options.databasesDir
    ? {
        load: () => ensureStore().load(),
        saveSettings: (settings, updatedAtMs) => ensureStore().saveSettings(settings, updatedAtMs),
        saveKeyState: (state) => ensureStore().saveKeyState(state),
        saveEndpointHealth: (health) => ensureStore().saveEndpointHealth(health),
        saveDiscoveredModels: (provider, models, fetchedAtMs) =>
          ensureStore().saveDiscoveredModels(provider, models, fetchedAtMs),
        recordUsage: (entry) => ensureStore().recordUsage?.(entry) ?? Promise.resolve()
      }
    : undefined;
  const keyOwners = new Map<string, { ownerId: string | undefined; updatedAtMs: number }>();

  const service = createModelRouterService({
    persistence,
    resolveDefaultChoice: async () => {
      const choice = await options.secretKeys.modelKeys.resolveAssistant();
      if (!choice.ok || !choice.model) return null;
      const provider = normalizeModelProviderId(choice.provider);
      if (!provider) return null;
      return { provider, model: choice.model };
    },
    fetchImpl: options.fetchImpl,
    now: options.now,
    keySource: {
      listKeys: async (): Promise<ModelRouterKeyRecord[]> => {
        const snapshot = await options.secretKeys.snapshot();
        const records: ModelRouterKeyRecord[] = [];
        for (const key of snapshot.keys) {
          if (key.kind !== "llm") continue;
          const providerId = normalizeModelProviderId(key.provider);
          if (!providerId) continue;
          const entry = getProviderCatalogEntry(providerId);
          const meta = readModelKeyRouterMeta(
            (key.metadata as Record<string, unknown> | undefined)?.routerMeta
          );
          keyOwners.set(key.id, { ownerId: key.createdBy, updatedAtMs: key.updatedAtMs });
          records.push({
            keyId: key.id,
            name: key.name,
            provider: providerId,
            enabled: key.enabled,
            hasSecret: entry.keyPolicy !== "none",
            billingClass: meta?.billingClass ?? defaultBillingClass(entry),
            priority: meta?.priority ?? 100,
            quotaGroup: meta?.quotaGroup ?? null,
            accountId: meta?.accountId ?? null,
            baseUrl: meta?.baseUrl ?? null,
            apiKind: meta?.apiKind ?? null,
            rpmLimit: meta?.rpmLimit ?? null,
            rpdLimit: meta?.rpdLimit ?? null,
            freeOnly: meta?.freeOnly ?? false,
            createdAtMs: key.createdAtMs,
            updatedAtMs: key.updatedAtMs
          });
        }
        return records;
      },
      resolveSecret: async (key: ModelRouterKeyRecord): Promise<string> => {
        if (!key.hasSecret) return "";
        const owner = keyOwners.get(key.keyId);
        const ownerUserId = owner?.ownerId;
        if (!ownerUserId) {
          throw new Error(`Model key "${key.name}" has no owner identity and cannot be released.`);
        }
        const activeActor = currentModelRouterActor();
        const actingGateway = ClientGatewayRuntimeTransport.acting();
        const unlockedSessionId = options.secretKeys.unlockedSessionFor(ownerUserId);
        const principal = activeActor
          ?? (actingGateway?.sessionId && actingGateway.operatorUserId
            ? {
                userId: actingGateway.operatorUserId,
                sessionId: `${AUTOMATION_STUDIO_PAIRED_CLIENT_SESSION_PREFIX}${actingGateway.sessionId}`
              }
            : null)
          ?? options.resolvePrincipal?.(ownerUserId)
          ?? (unlockedSessionId ? { userId: ownerUserId, sessionId: unlockedSessionId } : null);
        if (!principal) {
          throw new Error("No authenticated session is available to authorize this model key.");
        }
        const auth = await options.sessionKeyPorts.createUseAuthorization({
          id: key.keyId,
          userId: principal.userId,
          sessionId: principal.sessionId,
          ttlMs: DEFAULT_REVEAL_TTL_MS,
          ...(principal.userId !== ownerUserId ? { workspaceAssistant: true as const } : {})
        });
        try {
          const revealed = await options.sessionKeyPorts.revealKeyWithAuthorization({
            authorizationId: auth.authorizationId,
            id: key.keyId
          });
          return revealed.value;
        } catch (err) {
          options.sessionKeyPorts.revokeRevealAuthorization(auth.authorizationId);
          throw err;
        }
      }
    }
  });

  return {
    service,
    close: async () => {
      if (!db || closed) return;
      closed = true;
      const target = db;
      db = undefined;
      innerStore = undefined;
      await new Promise<void>((resolve) => {
        target.close(() => resolve());
      });
    }
  };
}

/** Adapts Core's `ModelRouterService` to the structural `SymbolicLlmCompleter` hybrid port. */
export function createModelRouterSymbolicCompleter(
  service: ModelRouterService
): SymbolicLlmCompleter {
  return {
    async complete(request) {
      const response = await service.complete({
        role: request.role,
        system: request.system,
        messages: [{ role: "user", content: request.prompt }],
        maxTokens: request.maxTokens
      });
      return {
        text: response.text,
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        costUsd: response.usage.estimatedCostUsd,
        provider: response.provider,
        model: response.model
      };
    }
  };
}
