import type { ClientGatewayRecordingEvent } from "../../../client-gateway/recording/index.ts";

/** What a client reports of a person's own act, as `client.recording_event` carries it. */
export type EnvironmentRecordingEvent = Pick<ClientGatewayRecordingEvent, "eventType" | "timestamp" | "sourceId" | "target" | "payload" | "metadata">;
