// Public subpath `fluxiq/local`: embedded zero-panel, zero-daemon local FluxIQ mode.

export { createLocalFluxIQ } from "./create-local-fluxiq.ts";
export type {
  LocalActionOutcome,
  LocalApiKeySource,
  LocalAttachedClient,
  LocalClientBinding,
  LocalClientGateway,
  LocalClientGatewayOptions,
  LocalEnvironmentBinding,
  LocalFluxIQ,
  LocalFluxIQOptions,
  LocalModelConfig
} from "./types.ts";

export { defineEnvironment, environmentNodeId } from "@fluxiq/contracts/environment-nodes";
export type {
  Environment,
  EnvironmentAction,
  EnvironmentActionCall,
  EnvironmentActionReply,
  EnvironmentActionResult,
  EnvironmentActions,
  EnvironmentDefinition,
  EnvironmentNode,
  EnvironmentNodeAttributeDeclaration,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue,
  EnvironmentNodeAttributes,
  EnvironmentNodeBounds,
  EnvironmentNodeCompare,
  EnvironmentNodeIdentity,
  EnvironmentNodeModelFormat,
  EnvironmentRecordingEvent,
  EnvironmentRecordingMapper,
  EnvironmentScope,
  EnvironmentTrace,
  EnvironmentView,
  EnvironmentWords
} from "@fluxiq/contracts/environment-nodes";

export { defineFluxNode, pipeline, secret, z } from "@fluxiq/sdk";
export type { AnyFluxNode, BuiltPipeline, FluxNode, FluxNodeCheck, FluxNodeDefinition } from "@fluxiq/sdk";
