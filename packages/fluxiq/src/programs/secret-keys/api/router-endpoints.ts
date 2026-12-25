// Secret Keys endpoints for Core's built-in MeritRouter engine (status, settings, key probe, endpoint probe, model discovery).

import {
  isModelProviderId,
  normalizeModelProviderId,
  type ModelApiKind,
  type ModelRouterSettingsPatch
} from "@fluxiq/contracts/platform";
import {
  runWithModelRouterActor,
  type ModelRouterService
} from "../../../runtime/models/router/index.ts";
import type { GlobalProgramApiRegistry } from "../../_shared/api.ts";
import { endpointResource } from "../../_shared/iam/index.ts";
import {
  SECRET_KEYS_ENDPOINTS,
  type DiscoverModelsRequest,
  type ProbeEndpointsRequest,
  type ProbeKeyRequest
} from "./contracts.ts";

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function runSafe(fn: () => Promise<{ ok: true; payload: unknown }>): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  try {
    return await fn();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function registerSecretKeysRouterEndpoints(
  registry: GlobalProgramApiRegistry,
  modelRouter: ModelRouterService
): void {
  registry.register({
    programId: "secret-keys",
    endpoint: SECRET_KEYS_ENDPOINTS.routerStatus,
    permission: "programs.read",
    classification: "read",
    action: "secrets:RouterStatus",
    accessLevel: "Read",
    resource: endpointResource.workspace(),
    assistant: { hidden: "Internal router diagnostics and health snapshot." },
    handler: async () => runSafe(async () => ({ ok: true, payload: await modelRouter.getStatus() }))
  });

  registry.register({
    programId: "secret-keys",
    endpoint: SECRET_KEYS_ENDPOINTS.updateRouterSettings,
    auditOutcome: true,
    permission: "secrets.manage",
    classification: "authoring",
    accessLevel: "Write",
    resource: endpointResource.workspace(),
    assistant: { hidden: "Changes workspace model routing policy and endpoint overrides." },
    handler: async (request) => {
      const patch = recordOf(request.payload) as ModelRouterSettingsPatch;
      return runSafe(async () => ({ ok: true, payload: await modelRouter.updateSettings(patch) }));
    }
  });

  registry.register({
    programId: "secret-keys",
    endpoint: SECRET_KEYS_ENDPOINTS.probeKey,
    permission: "secrets.manage",
    classification: "authoring",
    accessLevel: "Write",
    resource: endpointResource.workspace(),
    assistant: { hidden: "May accept a raw candidate key value to validate before saving." },
    handler: async (request) => {
      const raw = recordOf(request.payload) as ProbeKeyRequest;
      const provider = raw.provider ? normalizeModelProviderId(raw.provider) : undefined;
      if (raw.provider !== undefined && !provider) {
        return { ok: false, error: `Unsupported provider ${JSON.stringify(raw.provider)}.` };
      }
      if (!raw.keyId && !provider) {
        return { ok: false, error: "Either keyId or provider is required." };
      }
      const apiKind: ModelApiKind | null | undefined = raw.apiKind;
      return runWithModelRouterActor(request.actor, () =>
        runSafe(async () => ({
          ok: true,
          payload: await modelRouter.probeKey({
            ...(typeof raw.keyId === "string" && raw.keyId ? { keyId: raw.keyId } : {}),
            ...(provider ? { provider } : {}),
            ...(typeof raw.value === "string" ? { apiKey: raw.value } : {}),
            ...(raw.accountId !== undefined ? { accountId: raw.accountId } : {}),
            ...(raw.baseUrl !== undefined ? { baseUrl: raw.baseUrl } : {}),
            ...(apiKind !== undefined ? { apiKind } : {})
          })
        }))
      );
    }
  });

  registry.register({
    programId: "secret-keys",
    endpoint: SECRET_KEYS_ENDPOINTS.probeEndpoints,
    permission: "secrets.manage",
    classification: "authoring",
    accessLevel: "Write",
    resource: endpointResource.workspace(),
    assistant: { hidden: "Runs active latency probes against configured router endpoints." },
    handler: async (request) => {
      const raw = recordOf(request.payload) as ProbeEndpointsRequest;
      return runWithModelRouterActor(request.actor, () =>
        runSafe(async () => ({
          ok: true,
          payload: await modelRouter.probeEndpoints({
            ...(typeof raw.force === "boolean" ? { force: raw.force } : {}),
            ...(typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs) ? { timeoutMs: raw.timeoutMs } : {}),
            ...(typeof raw.concurrency === "number" && Number.isFinite(raw.concurrency) ? { concurrency: raw.concurrency } : {})
          })
        }))
      );
    }
  });

  registry.register({
    programId: "secret-keys",
    endpoint: SECRET_KEYS_ENDPOINTS.discoverModels,
    permission: "secrets.manage",
    classification: "authoring",
    accessLevel: "Write",
    resource: endpointResource.workspace(),
    assistant: { hidden: "May accept a candidate key value to list provider models." },
    handler: async (request) => {
      const raw = recordOf(request.payload) as Partial<DiscoverModelsRequest>;
      const provider = isModelProviderId(raw.provider) ? raw.provider : normalizeModelProviderId(raw.provider);
      if (!provider) {
        return { ok: false, error: `Unsupported provider ${JSON.stringify(raw.provider)}.` };
      }
      return runWithModelRouterActor(request.actor, () =>
        runSafe(async () => ({
          ok: true,
          payload: await modelRouter.discoverModels({
            provider,
            ...(typeof raw.keyId === "string" && raw.keyId ? { keyId: raw.keyId } : {}),
            ...(typeof raw.value === "string" ? { apiKey: raw.value } : {}),
            ...(raw.accountId !== undefined ? { accountId: raw.accountId } : {}),
            ...(raw.baseUrl !== undefined ? { baseUrl: raw.baseUrl } : {})
          })
        }))
      );
    }
  });
}
