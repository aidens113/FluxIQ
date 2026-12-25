import type {
  DiscoverModelsRequest,
  DiscoverModelsResponse,
  ProbeEndpointsRequest,
  ProbeEndpointsResponse,
  ProbeKeyRequest,
  ProbeKeyResponse,
  RouterStatusResponse,
  UpdateRouterSettingsRequest
} from "fluxiq/secret-keys";
import { modelAccessFromCore, type CoreModelAccess, type ModelAccessState, type ModelKeysPort, type ModelKeysResult } from "@fluxiq/ui-components";
import type { ProgramCommandTransport } from "../../automation-studio/data/program-transport";
import { sharedPanelChanges, type PanelChangesPort } from "../../panel-changes";
import { readCoreModelAccess } from "../access";
import { keyFailure } from "./key-failure";

/** The panel's model-keys port: the card's port, router controls/probes, plus change notifications. */
export type PanelModelKeysPort = ModelKeysPort & {
  /** Hears the key's pushed state (`model-access` on the page's change stream): `null` means "changed, read again". Returns a stop function. */
  subscribe(listener: (state: ModelAccessState | null) => void): () => void;
  /** Calls `listener` after every save, replace, remove or router update through this port, and after `notify`. Returns a stop function. */
  onChange(listener: () => void): () => void;
  /** Tells listeners the keys may have changed (a chat that failed, a key changed elsewhere on the page). */
  notify(): void;
  /** Reads Core's live MeritRouter status, key health, endpoint health, breakers, and discovered models. */
  routerStatus(): Promise<ModelKeysResult<{ status: RouterStatusResponse }>>;
  /** Updates Core's MeritRouter settings and returns the refreshed status. */
  updateRouterSettings(patch: UpdateRouterSettingsRequest): Promise<ModelKeysResult<{ status: RouterStatusResponse }>>;
  /** Runs a zero-token provider key probe via Core (`probe-key`). */
  probeKey(request: ProbeKeyRequest): Promise<ModelKeysResult<{ probe: ProbeKeyResponse }>>;
  /** Runs active endpoint latency probes via Core (`probe-endpoints`). */
  probeEndpoints(request?: ProbeEndpointsRequest): Promise<ModelKeysResult<{ response: ProbeEndpointsResponse }>>;
  /** Lists provider models via Core (`discover-models`). */
  discoverModels(request: DiscoverModelsRequest): Promise<ModelKeysResult<{ discovery: DiscoverModelsResponse }>>;
};

const COULD_NOT_READ = "Couldn't check your AI key just now.";

/**
 * The key card's port over the Secret Keys program. Supports all 27 MeritRouter providers, optional `routerMeta`
 * on create-key, keyless local providers (`ollama`), and the five Core router endpoints (`router-status`,
 * `update-router-settings`, `probe-key`, `probe-endpoints`, `discover-models`). Uses canonical provider IDs.
 * Type-only imports from `fluxiq/secret-keys` keep browser bundles free of server runtime code.
 */
export function createPanelModelKeysPort(secretKeys: ProgramCommandTransport, changes: () => PanelChangesPort = sharedPanelChanges): PanelModelKeysPort {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const hear = (call: () => void): (() => void) => {
    let first = true;
    return changes().subscribe({
      modelAccess: call,
      opened: () => {
        if (first) first = false;
        else call();
      }
    });
  };
  let answered: CoreModelAccess | null = null;
  const keep = (payload: { modelAccess?: unknown } | undefined) => {
    answered = readCoreModelAccess(payload?.modelAccess);
  };
  return {
    canWrite: true,
    onChange(listener) {
      listeners.add(listener);
      const stop = hear(listener);
      return () => {
        listeners.delete(listener);
        stop();
      };
    },
    subscribe: (listener) => hear(() => listener(null)),
    notify,
    async readState() {
      if (answered) {
        const access = answered;
        answered = null;
        return { ok: true, state: modelAccessFromCore(access), ...(access.key?.id ? { keyId: access.key.id } : {}) };
      }
      const response = await secretKeys.get<{ modelAccess?: unknown }>("snapshot");
      if (!response.ok || !response.payload) return { ok: false, message: COULD_NOT_READ };
      const access = readCoreModelAccess(response.payload.modelAccess);
      return { ok: true, state: modelAccessFromCore(access), ...(access?.key?.id ? { keyId: access.key.id } : {}) };
    },
    async save(request) {
      const response = await secretKeys.post<{ id?: unknown; modelAccess?: unknown }>("create-key", {
        name: request.name?.trim() || "AI key",
        value: request.value,
        kind: "llm",
        provider: request.provider,
        scope: "global",
        scopeRef: "",
        description: "",
        metadata: {},
        enabled: true,
        ...(request.routerMeta ? { routerMeta: request.routerMeta } : {})
      });
      if (!response.ok) return { ok: false, message: keyFailure(response) };
      keep(response.payload);
      notify();
      const id = response.payload?.id;
      return { ok: true, ...(typeof id === "string" && id ? { keyId: id } : {}) };
    },
    async replace(keyId, value) {
      const response = await secretKeys.post<{ modelAccess?: unknown }>("rotate-key", { id: keyId, value });
      if (!response.ok) return { ok: false, message: keyFailure(response) };
      keep(response.payload);
      notify();
      return { ok: true };
    },
    async remove(keyId) {
      const response = await secretKeys.post("delete-key", { id: keyId });
      if (!response.ok) return { ok: false, message: keyFailure(response) };
      notify();
      return { ok: true };
    },
    async routerStatus() {
      const response = await secretKeys.get<RouterStatusResponse>("router-status");
      if (!response.ok || !response.payload) return { ok: false, message: keyFailure(response) };
      return { ok: true, status: response.payload };
    },
    async updateRouterSettings(patch) {
      const response = await secretKeys.post<RouterStatusResponse>("update-router-settings", patch);
      if (!response.ok || !response.payload) return { ok: false, message: keyFailure(response) };
      notify();
      return { ok: true, status: response.payload };
    },
    async probeKey(request) {
      const response = await secretKeys.post<ProbeKeyResponse>("probe-key", request);
      if (!response.ok || !response.payload) return { ok: false, message: keyFailure(response) };
      notify();
      return { ok: true, probe: response.payload };
    },
    async probeEndpoints(request) {
      const response = await secretKeys.post<ProbeEndpointsResponse>("probe-endpoints", request ?? {});
      if (!response.ok || !response.payload) return { ok: false, message: keyFailure(response) };
      notify();
      return { ok: true, response: response.payload };
    },
    async discoverModels(request) {
      const response = await secretKeys.post<DiscoverModelsResponse>("discover-models", request);
      if (!response.ok || !response.payload) return { ok: false, message: keyFailure(response) };
      notify();
      return { ok: true, discovery: response.payload };
    }
  };
}
