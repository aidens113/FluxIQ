"use client";

import type {
  DiscoverModelsResponse,
  ProbeEndpointsResponse,
  ProbeKeyResponse,
  RouterStatusResponse,
  UpdateRouterSettingsRequest
} from "fluxiq/secret-keys";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  assistantModelPayload,
  removeKey,
  replaceKey,
  resolveProviderCatalogId,
  type RemoveOutcome,
  type RouterKeyMeta,
  type SettingsKey,
  type SettingsModelChoices,
  type SettingsPort
} from "../model";

export type SettingsAllowance = { allowanceUsd: number; chosen: boolean; defaultUsd: number };

export type SettingsProbeSummary = { ok: boolean; detail: string; outcome?: string; latencyMs?: number };
export type SettingsDiscoverySummary = { ok: boolean; detail: string; count?: number };

export type SettingsData = {
  loading: boolean;
  /** Plain words when the page could not read what it needs; empty otherwise. */
  loadError: string;
  keys: SettingsKey[];
  /** The server's answer, with `mayChoose` set from the hook's options (never from the server). */
  choices: SettingsModelChoices;
  allowance: SettingsAllowance | null;
  /** Live MeritRouter status, key health, endpoint health, breakers, and discovered models. */
  routerStatus?: RouterStatusResponse | null | undefined;
  /** Error text when `router-status` could not be loaded (never blocks key management). */
  routerError?: string | undefined;
  /** Each action answers with an error sentence, or "" when it worked. */
  setDefault(keyId: string): Promise<string>;
  /** The person offers their own key to the workspace, or withdraws it. */
  offer(keyId: string, offered: boolean): Promise<string>;
  saveAssistant(pick: { keyId: string; model: string }): Promise<string>;
  saveAllowance(usd: number | null): Promise<string>;
  /** Replaces a key's value in one call; a key needs no password. */
  replace(keyId: string, value: string): Promise<string>;
  /** Removes a key in one call; a key needs no password. */
  remove(keyId: string): Promise<RemoveOutcome>;
  /** Saves per-key MeritRouter scheduling metadata (`update-key` with `routerMeta`). */
  updateKeyRouterMeta?(keyId: string, routerMeta: RouterKeyMeta): Promise<string>;
  /** Updates workspace MeritRouter policy and overrides (`update-router-settings`). */
  updateRouterSettings?(patch: UpdateRouterSettingsRequest): Promise<string>;
  /** Runs a zero-token provider key probe (`probe-key`). */
  probeKey?(keyId: string): Promise<SettingsProbeSummary>;
  /** Runs active endpoint latency probes (`probe-endpoints`). */
  probeEndpoints?(force?: boolean): Promise<string>;
  /** Lists provider models (`discover-models`). */
  discoverModels?(provider: string, keyId?: string): Promise<SettingsDiscoverySummary>;
  /** Reads the keys and choices again, for a change made elsewhere on the page. */
  reload(): Promise<void>;
};

const NO_CHOICES: SettingsModelChoices = { defaultKeyId: null, assistantKeyId: null, assistantModel: null, assistantProvider: null, assistantAllowanceUsd: null };
const COULD_NOT = "That did not work. Try again.";

/**
 * What the panel knows about the signed-in person. `mayChooseForWorkspace`:
 * whether they may change the workspace's default key and the assistant's key
 * and model (`mayChooseWorkspaceKeys` of their role's permissions); left out,
 * the page offers both and the server decides.
 */
export type SettingsDataOptions = { mayChooseForWorkspace?: boolean | undefined };

/** Reads what Settings shows and runs its changes through the port, reading again after each one. */
export function useSettingsData(port: SettingsPort, options: SettingsDataOptions = {}): SettingsData {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [keys, setKeys] = useState<SettingsKey[]>([]);
  const [answer, setAnswer] = useState<SettingsModelChoices>(NO_CHOICES);
  const [routerStatus, setRouterStatus] = useState<RouterStatusResponse | null>(null);
  const [routerError, setRouterError] = useState("");
  const mayChoose = options.mayChooseForWorkspace ?? true;
  const choices = useMemo<SettingsModelChoices>(() => ({ ...answer, mayChoose }), [answer, mayChoose]);
  const [allowance, setAllowance] = useState<SettingsAllowance | null>(null);
  const mounted = useRef(true);
  const autoDiscovered = useRef(new Set<string>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const [snapshot, model, spend, router] = await Promise.all([
      port.call<{ keys?: SettingsKey[] }>("secret-keys", "snapshot"),
      port.call<SettingsModelChoices>("secret-keys", "get-assistant-model"),
      port.call<SettingsAllowance>("automation-studio", "get-panel-assistant-allowance"),
      port.call<RouterStatusResponse>("secret-keys", "router-status")
    ]);
    if (!mounted.current) return;
    setLoading(false);
    if (!snapshot.ok || !snapshot.payload?.keys) {
      setLoadError("Your keys could not be read. Try again in a moment.");
      return;
    }
    const nextKeys = snapshot.payload.keys;
    setLoadError("");
    setKeys(nextKeys);
    if (model.ok && model.payload) setAnswer(model.payload);
    if (spend.ok && spend.payload) setAllowance(spend.payload);
    if (router.ok && router.payload) {
      const nextStatus = router.payload;
      setRouterStatus(nextStatus);
      setRouterError("");
      // Auto-discover live provider models once per enabled key when none are cached yet.
      const toDiscover: Array<{ providerId: string; keyId: string; token: string }> = [];
      for (const key of nextKeys) {
        if (key.kind !== "llm" || !key.enabled) continue;
        const providerId = resolveProviderCatalogId(key.provider);
        if (!providerId) continue;
        if ((nextStatus.discoveredModels[providerId]?.length ?? 0) > 0) continue;
        const token = `${providerId}:${key.id}`;
        if (autoDiscovered.current.has(token)) continue;
        autoDiscovered.current.add(token);
        toDiscover.push({ providerId, keyId: key.id, token });
      }
      if (toDiscover.length > 0) {
        void Promise.all(
          toDiscover.map((item) =>
            port.call<DiscoverModelsResponse>("secret-keys", "discover-models", {
              provider: item.providerId,
              keyId: item.keyId
            })
          )
        ).then(async (results) => {
          if (!mounted.current) return;
          if (results.some((res) => res.ok && res.payload?.ok && res.payload.models.length > 0)) {
            const updated = await port.call<RouterStatusResponse>("secret-keys", "router-status");
            if (mounted.current && updated.ok && updated.payload) {
              setRouterStatus(updated.payload);
            }
          }
        });
      }
    } else {
      setRouterError(router.error || "Routing status could not be loaded.");
    }
  }, [port]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const change = useCallback(
    async (run: () => Promise<{ ok: boolean; error?: string }>): Promise<string> => {
      const result = await run();
      if (result.ok) await refresh();
      return result.ok ? "" : result.error || COULD_NOT;
    },
    [refresh]
  );

  return {
    loading,
    loadError,
    keys,
    choices,
    allowance,
    routerStatus,
    routerError,
    setDefault: (keyId) => change(() => port.call("secret-keys", "set-default-key", { id: keyId })),
    offer: (keyId, offered) => change(() => port.call("secret-keys", "offer-key", { id: keyId, offered })),
    saveAssistant: (pick) => change(() => port.call("secret-keys", "set-assistant-model", assistantModelPayload(pick))),
    saveAllowance: (usd) => change(() => port.call("automation-studio", "set-panel-assistant-allowance", { allowanceUsd: usd })),
    replace: async (keyId, value) => {
      const failure = await replaceKey(port, keyId, value);
      if (!failure) await refresh();
      return failure;
    },
    remove: async (keyId) => {
      const outcome = await removeKey(port, keyId);
      if (outcome.kind === "removed") await refresh();
      return outcome;
    },
    updateKeyRouterMeta: (keyId, routerMeta) =>
      change(() => port.call("secret-keys", "update-key", { id: keyId, routerMeta })),
    updateRouterSettings: async (patch) => {
      const result = await port.call<RouterStatusResponse>("secret-keys", "update-router-settings", patch);
      if (result.ok && result.payload) {
        if (mounted.current) {
          setRouterStatus(result.payload);
          setRouterError("");
        }
        return "";
      }
      return result.error || COULD_NOT;
    },
    probeKey: async (keyId) => {
      const result = await port.call<ProbeKeyResponse>("secret-keys", "probe-key", { keyId });
      await refresh();
      if (!result.ok || !result.payload) return { ok: false, detail: result.error || COULD_NOT };
      const p = result.payload;
      return {
        ok: p.ok,
        outcome: p.outcome,
        latencyMs: p.latencyMs,
        detail: p.detail || (p.ok ? `Key answered in ${Math.round(p.latencyMs)} ms.` : `Probe outcome: ${p.outcome}.`)
      };
    },
    probeEndpoints: async (force = true) => {
      const result = await port.call<ProbeEndpointsResponse>("secret-keys", "probe-endpoints", { force });
      await refresh();
      if (!result.ok || !result.payload) return result.error || COULD_NOT;
      return "";
    },
    discoverModels: async (provider, keyId) => {
      const result = await port.call<DiscoverModelsResponse>("secret-keys", "discover-models", {
        provider,
        ...(keyId ? { keyId } : {})
      });
      await refresh();
      if (!result.ok || !result.payload) return { ok: false, detail: result.error || COULD_NOT };
      const d = result.payload;
      return {
        ok: d.ok,
        count: d.models.length,
        detail: d.ok ? `Found ${d.models.length} model${d.models.length === 1 ? "" : "s"}.` : d.error || COULD_NOT
      };
    },
    reload: refresh
  };
}
