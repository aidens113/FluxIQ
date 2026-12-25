// Public types for embedded zero-panel, zero-daemon local FluxIQ runs (`fluxiq/local`).

import type { ClientGatewayActionResultStatus, ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type {
  Environment,
  EnvironmentPrepareHint,
  EnvironmentRecordingEvent,
  EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { ModelApiKind, ModelProviderId } from "@fluxiq/contracts/platform";
import type { FluxIQ } from "@fluxiq/sdk";
import type { ClientGatewayHostEnrolmentRequest, ClientGatewayHostEnrolmentTicket } from "../client-gateway/index.ts";
import type { AutomationStudioLlmProvider } from "../runtime/llm/index.ts";

/** Outcome returned by an embedded local environment's `perform` callback. */
export type LocalActionOutcome = {
  status?: ClientGatewayActionResultStatus;
  acted?: false;
  view?: EnvironmentView;
  data?: JsonValue;
  facts?: JsonObject;
  message?: string;
  error?: string;
};

/** In-process environment binding wired to Core's client gateway and runtime. */
export type LocalEnvironmentBinding = {
  environment: Environment;
  capture(): EnvironmentView | Promise<EnvironmentView>;
  perform(action: string, refs: Record<string, string>, params: JsonObject): LocalActionOutcome | Promise<LocalActionOutcome>;
  /** Advisory non-blocking hook invoked when the server sends `server.prepare_hint`. */
  prepare?(hint: EnvironmentPrepareHint): void | Promise<void>;
  /** Optional non-fatal diagnostic hook invoked if `prepare` throws or rejects. */
  onPrepareError?: (error: unknown, hint: EnvironmentPrepareHint) => void;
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
  /** Advisory non-blocking hook invoked when the server sends `server.prepare_hint`. */
  prepare?(hint: EnvironmentPrepareHint): void | Promise<void>;
  /** Optional non-fatal diagnostic hook invoked if `prepare` throws or rejects. */
  onPrepareError?: (error: unknown, hint: EnvironmentPrepareHint) => void;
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

/** Model configuration for `createLocalFluxIQ`: either a keyed/local catalog provider or a custom provider. */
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
  | { provider: AutomationStudioLlmProvider };

/** Optional WebSocket client gateway + managed-client HTTP listener configuration for `createLocalFluxIQ`. */
export type LocalClientGatewayOptions = {
  host?: string;
  port?: number;
  httpHost?: string;
  httpPort?: number;
  allowedOrigins?: readonly string[];
  allowPublicBind?: boolean;
};

/** Active WebSocket client gateway and managed-client HTTP handle exposed on `LocalFluxIQ` when configured. */
export type LocalClientGateway = {
  readonly gatewayUrl: string;
  readonly coreApiUrl: string;
  issueHostEnrolment(input: ClientGatewayHostEnrolmentRequest): Promise<ClientGatewayHostEnrolmentTicket>;
  revokeManagedHost(hostId: string, reason?: string): Promise<number>;
  listConnectedClients(): Promise<readonly ClientGatewaySession[]>;
};

/** Options accepted by `createLocalFluxIQ` and `FluxIQ.local()`. */
export type LocalFluxIQOptions = {
  dataDir?: string;
  model?: LocalModelConfig;
  environments?: readonly (LocalEnvironmentBinding | Environment)[];
  settings?: FluxIQClientSettings;
  clientGateway?: LocalClientGatewayOptions;
};

/** Embedded local `FluxIQ` SDK handle owning an in-process runtime and loopback API listener. */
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
