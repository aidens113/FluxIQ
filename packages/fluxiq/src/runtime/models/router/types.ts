// Core types and port interfaces for FluxIQ Core's built-in MeritRouter engine.

import type {
  ModelApiKind,
  ModelBillingClass,
  ModelDiscoveryResult,
  ModelEndpointProbeResponse,
  ModelKeyProbeResult,
  ModelPaidPolicy,
  ModelProviderId,
  ModelRouterEndpointHealth,
  ModelRouterRole,
  ModelRouterSettings,
  ModelRouterSettingsPatch,
  ModelRouterStatus,
  KeyHealthStatus
} from "@fluxiq/contracts/platform";
import type {
  OpenAiCompatibleMessage,
  OpenAiCompatibleToolCall,
  OpenAiCompatibleToolDefinition
} from "../providers/index.ts";

export type ModelRouterKeyRecord = {
  keyId: string;
  name: string;
  provider: ModelProviderId;
  enabled: boolean;
  hasSecret: boolean;
  billingClass: ModelBillingClass;
  priority: number;
  quotaGroup: string | null;
  accountId: string | null;
  baseUrl: string | null;
  apiKind: ModelApiKind | null;
  rpmLimit: number | null;
  rpdLimit: number | null;
  freeOnly: boolean;
  customHeaders?: Readonly<Record<string, string>> | undefined;
  createdAtMs: number;
  updatedAtMs: number;
};

export type ModelRouterKeyState = {
  keyId: string;
  status: KeyHealthStatus;
  coolingUntilMs: number | null;
  outOfCreditsUntilMs: number | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastUsedAtMs: number | null;
  selectedSeq: number;
  notInPlanUntil: Record<string, number>;
  updatedAtMs: number;
};

export type ModelRouterUsageSnapshot = {
  rpmUsed: number;
  rpdUsed: number;
};

export type ModelRouterUsageRecord = {
  keyId: string;
  provider: ModelProviderId;
  model: string;
  tokensIn: number;
  tokensOut: number;
  atMs: number;
};

export type ModelRouterPersistedState = {
  settings: ModelRouterSettings;
  settingsUpdatedAtMs: number;
  keyStates: ModelRouterKeyState[];
  endpointHealth: ModelRouterEndpointHealth[];
  discoveredModels: Record<string, string[]>;
};

export type ModelRouterPersistencePort = {
  load(): Promise<Partial<ModelRouterPersistedState> | null>;
  saveSettings(settings: ModelRouterSettings, updatedAtMs: number): Promise<void>;
  saveKeyState(state: ModelRouterKeyState): Promise<void>;
  saveEndpointHealth(health: ModelRouterEndpointHealth): Promise<void>;
  saveDiscoveredModels(provider: ModelProviderId, models: readonly string[], fetchedAtMs: number): Promise<void>;
  recordUsage?(entry: ModelRouterUsageRecord): Promise<void>;
};

export type ModelRouterKeySourcePort = {
  listKeys(): Promise<ModelRouterKeyRecord[]>;
  resolveSecret(key: ModelRouterKeyRecord): Promise<string>;
};

export type ModelRouterCompleteRequest = {
  messages: readonly OpenAiCompatibleMessage[];
  system?: string | undefined;
  role?: ModelRouterRole | undefined;
  model?: string | undefined;
  providerHint?: ModelProviderId | undefined;
  paidPolicyOverride?: ModelPaidPolicy | undefined;
  maxTokens?: number | undefined;
  temperature?: number | undefined;
  timeoutMs?: number | undefined;
  stream?: boolean | undefined;
  tools?: readonly OpenAiCompatibleToolDefinition[] | undefined;
  toolChoice?: "auto" | "none" | "required" | { type: "function"; function: { name: string } } | undefined;
  responseFormat?: Record<string, unknown> | undefined;
  reasoningEffort?: "low" | "medium" | "high" | undefined;
  cacheKey?: string | undefined;
  stickyKey?: string | undefined;
  signal?: AbortSignal | undefined;
};

export type ModelRouterCompleteResponse = {
  endpointId: string;
  provider: ModelProviderId;
  model: string;
  servedModel: string | null;
  keyId: string | null;
  text: string;
  reasoningText: string | null;
  toolCalls: OpenAiCompatibleToolCall[];
  finishReason: string | null;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cachedInputTokens: number;
    reasoningTokens: number;
    estimatedCostUsd: number;
  };
  latencyMs: number;
  attempts: number;
};

export type ProbeKeyInput = {
  keyId?: string | undefined;
  provider?: ModelProviderId | undefined;
  apiKey?: string | undefined;
  accountId?: string | null | undefined;
  baseUrl?: string | null | undefined;
  apiKind?: ModelApiKind | null | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
};

export type ProbeEndpointsInput = {
  force?: boolean | undefined;
  timeoutMs?: number | undefined;
  concurrency?: number | undefined;
  signal?: AbortSignal | undefined;
};

export type DiscoverModelsInput = {
  provider: ModelProviderId;
  keyId?: string | undefined;
  apiKey?: string | undefined;
  accountId?: string | null | undefined;
  baseUrl?: string | null | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
};

export type ModelRouterService = {
  complete(request: ModelRouterCompleteRequest): Promise<ModelRouterCompleteResponse>;
  getStatus(): Promise<ModelRouterStatus>;
  updateSettings(patch: ModelRouterSettingsPatch): Promise<ModelRouterStatus>;
  probeKey(input: ProbeKeyInput): Promise<ModelKeyProbeResult>;
  probeEndpoints(input?: ProbeEndpointsInput): Promise<ModelEndpointProbeResponse>;
  discoverModels(input: DiscoverModelsInput): Promise<ModelDiscoveryResult>;
  recordDiscoveredModels(provider: ModelProviderId, models: readonly string[], fetchedAtMs?: number): Promise<void>;
  resetKeyHealth(keyId: string): Promise<void>;
  collectSecretsForRedaction(): Promise<string[]>;
};
