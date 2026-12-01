export * from "./automation-studio.ts";
export * from "./connection/index.ts";
export type { ClientGatewayCredentialWriteMetadata } from "./credential-write-metadata.ts";
export * from "./environment-client/index.ts";
export * from "./environment-test-client/index.ts";
export * from "./host-lease/index.ts";
export * from "./messages.ts";
export * from "./open-error.ts";
export * from "./outbox/index.ts";
export * from "./reconcile/index.ts";
export * from "./session-pick/index.ts";
export * from "./storage-area/index.ts";
export * from "./transport.ts";
export * from "./types.ts";

export {
  CLIENT_GATEWAY_ACTIVITY_CAPABILITY_ID,
  CLIENT_GATEWAY_ACTIVITY_RESOLUTIONS,
  CLIENT_GATEWAY_HOST_LEASE_REFUSAL_CODES,
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  type ClientGatewayActionCommand,
  type ClientGatewayActionResult,
  type ClientGatewayActivity,
  type ClientGatewayActivityAgent,
  type ClientGatewayActivityPhase,
  type ClientGatewayActivityProjectCard,
  type ClientGatewayActivityResolution,
  type ClientGatewayAppendRecordingEntryRequest,
  type ClientGatewayCapability,
  type ClientGatewayClientHello,
  type ClientGatewayClientMessage,
  type ClientGatewayClientType,
  type ClientGatewayEnvelope,
  type ClientGatewayHostLease,
  type ClientGatewayPairingChallenge,
  type ClientGatewayReconcileAnswer,
  type ClientGatewayRecordingEvent,
  type ClientGatewayServerMessage,
  type ClientGatewaySession,
  type ClientGatewaySnapshot,
  type ClientGatewayStartRecordingRequest,
  type ClientGatewayStateUpdate,
  type ClientGatewayStopRecordingRequest
} from "@fluxiq/contracts/client-gateway";

export type {
  AppendRecordingDomainEventRequest,
  AppendRecordingEntryRequest,
  CreateRecordingRequest,
  CreateRecordingSessionInput,
  FinalizeRecordingRequest,
  RecordingDomainDefinition,
  RecordingDomainEventInput,
  RecordingSession,
  StateSnapshot
} from "@fluxiq/contracts/automation";
