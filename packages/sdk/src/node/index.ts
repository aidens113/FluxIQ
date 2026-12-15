// Barrel for the Node-only connection: the Node `FluxIQ`, its options, and where it
// finds the server. Reads the environment, files and `~/.fluxiq`; never browser-safe.
export type { ConnectOptions } from "./connect-options.ts";
export { FluxIQ } from "./fluxiq.ts";
export type {
  LocalActionOutcome,
  LocalApiKeySource,
  LocalAttachedClient,
  LocalClientBinding,
  LocalClientGateway,
  LocalClientGatewayHostEnrolmentRequest,
  LocalClientGatewayHostEnrolmentTicket,
  LocalClientGatewayOptions,
  LocalEnvironmentBinding,
  LocalFluxIQ,
  LocalFluxIQOptions,
  LocalLlmProvider,
  LocalModelConfig
} from "./local-types.ts";
export { nodeLink } from "./node-link.ts";
export { resolveEndpoint } from "./resolve-endpoint.ts";
