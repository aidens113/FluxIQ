// Options, environment bindings, and handle shape for embedded local `FluxIQ.local()` runs.
// Node-only; kept independent of `fluxiq` so `@fluxiq/sdk` builds with zero dependency on it.

import type { ClientGatewayActionResultStatus } from "@fluxiq/contracts/client-gateway";
import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentRecordingEvent, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { FluxIQ } from "./fluxiq.ts";

/** Outcome returned by an embedded environment's `perform` callback. */
export type LocalActionOutcome = {
  status?: ClientGatewayActionResultStatus;
  acted?: false;
  view?: EnvironmentView;
  data?: JsonValue;
  facts?: JsonObject;
  message?: string;
  error?: string;
};

/** In-process binding for a defined environment driven by `FluxIQ.local()`. */
export type LocalEnvironmentBinding = {
  environment: Environment;
  capture(): EnvironmentView | Promise<EnvironmentView>;
  perform(action: string, refs: Record<string, string>, params: JsonObject): LocalActionOutcome | Promise<LocalActionOutcome>;
  clientId?: string;
  name?: string;
  onRecording?: (recording: { recordingId: string; description?: string } | undefined) => void;
};

/** Dynamic per-client binding attached to an already-registered local environment. */
export type LocalClientBinding = {
  environmentId: string;
  clientId: string;
  name?: string;
  capture(): EnvironmentView | Promise<EnvironmentView>;
  perform(action: string, refs: Record<string, string>, params: JsonObject): LocalActionOutcome | Promise<LocalActionOutcome>;
  onRecording?: (recording: { recordingId: string; description?: string } | undefined) => void;
};

/** Handle identifying a client session attached to a local FluxIQ environment. */
export type LocalAttachedClient = {
  readonly environmentId: string;
  readonly clientId: string;
  readonly sessionId: string;
};

/** Static or on-demand lazy API key supplier (e.g. reading from an encrypted Vault per call). */
export type LocalApiKeySource =
  | string
  | (() => string | null | undefined | Promise<string | null | undefined>);

/** Structural model provider contract compatible with Core's `AutomationStudioLlmProvider`. */
export type LocalLlmProvider = {
  metadata: {
    provider: string;
    model: string;
    version?: string;
    endpoint?: string;
    metadata?: JsonObject;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  runTask(request: any, execution?: { signal?: AbortSignal; progress?: () => void }): Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  whenReady?(request: any, execution?: { signal?: AbortSignal }): Promise<void>;
  observeHolds?(listener: (state: "started" | "ended", heldMs: number) => void): () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  measureInput?(request: any): { estimatedInputTokens: number; estimatedInputBytes: number };
  estimateCostUsd?(tokens: { inputTokens: number; outputTokens: number; cacheHitInputTokens?: number }): number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  servedBy?(request: any): LocalLlmProvider;
};

/** Configuration for `FluxIQ.local()`. */
export type LocalModelConfig =
  | { provider: "anthropic" | "deepseek"; apiKey: LocalApiKeySource; model?: string }
  | { provider: LocalLlmProvider };

export type LocalFluxIQOptions = {
  dataDir?: string;
  model?: LocalModelConfig;
  environments?: readonly (LocalEnvironmentBinding | Environment)[];
  settings?: FluxIQClientSettings;
};

/** Embedded local `FluxIQ` client with lifecycle, multi-client, model, and recording controls. */
export type LocalFluxIQ = FluxIQ & {
  readonly dataDir: string;
  attachClient(binding: LocalClientBinding): Promise<LocalAttachedClient>;
  detachClient(clientIdOrSessionId: string): Promise<void>;
  listClients(): readonly LocalAttachedClient[];
  setModel(model: LocalModelConfig | undefined): void;
  record(target: string, event: EnvironmentRecordingEvent): Promise<void>;
  refresh(target: string): Promise<void>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
};
