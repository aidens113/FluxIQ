import type { ClientGatewayStartRecordingRequest, ClientGatewayStopRecordingRequest } from "@fluxiq/contracts/client-gateway";

/** What a client's recording state sends: the two client messages that start and stop a recording on the client's own session. */
export type EnvironmentRecordingSender = {
  start(request: ClientGatewayStartRecordingRequest): Promise<void>;
  stop(request: ClientGatewayStopRecordingRequest): Promise<void>;
};
