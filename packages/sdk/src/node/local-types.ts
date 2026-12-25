// Options, environment bindings, and handle shape for embedded local `FluxIQ.local()` runs.
// Node-only; kept independent of `fluxiq` so `@fluxiq/sdk` builds with zero dependency on it.

import type {
  ClientGatewayActionResultStatus,
  ClientGatewayManagedHost,
  ClientGatewaySession
} from "@fluxiq/contracts/client-gateway";
import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentRecordingEvent, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ModelApiKind, ModelProviderId } from "@fluxiq/contracts/platform";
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
  | {
      provider: ModelProviderId;
      apiKey?: LocalApiKeySource;
      model?: string;
      baseUrl?: string;
      accountId?: string;
      apiKind?: ModelApiKind;
      customHeaders?: Readonly<Record<string, string>>;
      /** Optional custom `fetch` transport for in-process LLM routers/proxies (e.g. multi-key or multi-provider failover). */
      fetchImpl?: typeof fetch;
    }
  | { provider: LocalLlmProvider };

/** Optional WebSocket client gateway + managed-client HTTP listener configuration for `createLocalFluxIQ` / `FluxIQ.local()`. */
export type LocalClientGatewayOptions = {
  host?: string;
  port?: number;
  httpHost?: string;
  httpPort?: number;
  allowedOrigins?: readonly string[];
  allowPublicBind?: boolean;
};

/** Input accepted by `LocalClientGateway.issueHostEnrolment()` (mirrors Core `managedHosts.issueHostEnrolment`). */
export type LocalClientGatewayHostEnrolmentRequest = {
  hostId: string;
  domainId: string;
  profile: ClientGatewayManagedHost["profile"];
  ttlMs?: number;
  environment?: { workspaceId: string; environmentId: string };
};

/** One-time enrolment ticket minted by `LocalClientGateway.issueHostEnrolment()`. */
export type LocalClientGatewayHostEnrolmentTicket = {
  ticket: string;
  expiresAt: number;
};

/** Active WebSocket client gateway and managed-client HTTP handle exposed on `LocalFluxIQ` when `clientGateway` is configured. */
export type LocalClientGateway = {
  readonly gatewayUrl: string;
  readonly coreApiUrl: string;
  issueHostEnrolment(input: LocalClientGatewayHostEnrolmentRequest): Promise<LocalClientGatewayHostEnrolmentTicket>;
  revokeManagedHost(hostId: string, reason?: string): Promise<number>;
  listConnectedClients(): Promise<readonly ClientGatewaySession[]>;
};

export type LocalFluxIQOptions = {
  dataDir?: string;
  model?: LocalModelConfig;
  environments?: readonly (LocalEnvironmentBinding | Environment)[];
  settings?: FluxIQClientSettings;
  clientGateway?: LocalClientGatewayOptions;
};

/** Embedded local `FluxIQ` client with lifecycle, multi-client, model, and recording controls. */
export type LocalFluxIQ = FluxIQ & {
  readonly dataDir: string;
  readonly clientGateway?: LocalClientGateway | undefined;
  attachClient(binding: LocalClientBinding): Promise<LocalAttachedClient>;
  detachClient(clientIdOrSessionId: string): Promise<void>;
  listClients(): readonly LocalAttachedClient[];
  setModel(model: LocalModelConfig | undefined): void;
  record(target: string, event: EnvironmentRecordingEvent): Promise<void>;
  refresh(target: string): Promise<void>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
};
